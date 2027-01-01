"""Cross-process lifecycle management for an optional, locally launched ComfyUI."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

import psutil
from django.conf import settings

from api.ai_restore import comfyui_client, config


def _state_path():
    return Path(settings.BASE_DATA) / "comfyui_managed_state.json"


@contextmanager
def _lock():
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(str(path) + ".lock", "a+b") as stream:
        stream.seek(0)
        if not stream.read(1):
            stream.write(b"0")
            stream.flush()
        deadline = time.monotonic() + 90
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("ComfyUI state lock timed out")
                time.sleep(0.1)
        try:
            yield
        finally:
            if os.name == "nt":
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _read():
    try:
        value = json.loads(_state_path().read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def _write(state):
    path = _state_path()
    fd, name = tempfile.mkstemp(prefix=path.name, suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(state, stream, ensure_ascii=False)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def _owned(state):
    try:
        proc = psutil.Process(int(state["pid"]))
        return abs(proc.create_time() - float(state["process_created_at"])) < 0.01 and proc.is_running()
    except (KeyError, ValueError, TypeError, psutil.Error):
        return False


def discover_launch_path():
    path = str(config.load_config().get("comfyui_launch_path") or "").strip()
    if path:
        return path if Path(path).is_file() else None
    appdata = os.environ.get("APPDATA")
    if appdata:
        startup = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
        for name in ("Lumarcade ComfyUI.lnk", "Lumarcade ComfyUI.lnk.disabled"):
            candidate = startup / name
            if candidate.is_file():
                return str(candidate)
    return None


def launcher_status():
    state = _read()
    return {"can_auto_start": bool(discover_launch_path()), "managed_running": bool(state and _owned(state))}


def _online():
    return bool(comfyui_client.check_connection(str(config.load_config()["comfyui_url"])).get("reachable"))


def _launch(path):
    # Resolve shortcuts without shell execution so the tracked PID is the target.
    if path.lower().endswith((".lnk", ".lnk.disabled")):
        script = '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LUMARCADE_SHORTCUT); @{target=$s.TargetPath; args=$s.Arguments; cwd=$s.WorkingDirectory} | ConvertTo-Json -Compress'
        with tempfile.TemporaryDirectory() as directory:
            shortcut_path = path
            if path.lower().endswith(".disabled"):
                shortcut_path = str(Path(directory) / "comfyui.lnk")
                shutil.copyfile(path, shortcut_path)
            env = {**os.environ, "LUMARCADE_SHORTCUT": shortcut_path}
            result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], env=env, capture_output=True, text=True, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        shortcut = json.loads(result.stdout)
        target = shortcut["target"]
        args = shortcut.get("args") or ""
        command = subprocess.list2cmdline([target]) + (" " + args if args else "")
        cwd = shortcut.get("cwd") or str(Path(target).parent)
    else:
        target = path
        command = subprocess.list2cmdline([path])
        cwd = str(Path(path).parent)
    if os.name == "nt" and Path(target).suffix.lower() in (".bat", ".cmd"):
        command = subprocess.list2cmdline([os.environ.get("COMSPEC", "cmd.exe"), "/c"]) + " " + command
    return subprocess.Popen(command, cwd=cwd, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def ensure_comfyui_running():
    with _lock():
        state = _read()
        if _online():
            if state and _owned(state):
                state["last_active_at"] = time.time()
                _write(state)
            return {"ready": True, **launcher_status()}
        if state and _owned(state):
            process = psutil.Process(state["pid"])
        else:
            path = discover_launch_path()
            if not path:
                return {"ready": False, "error": "ComfyUI launch path not found", **launcher_status()}
            process = _launch(path)
            now = time.time()
            state = {"pid": process.pid, "started_at": now, "last_active_at": now, "launch_path": path, "process_created_at": psutil.Process(process.pid).create_time()}
            _write(state)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if _online():
                return {"ready": True, **launcher_status()}
            if not _owned(state):
                break
            time.sleep(1)
        return {"ready": False, "error": "ComfyUI did not become ready", **launcher_status()}


def touch_comfyui_activity():
    with _lock():
        state = _read()
        if state and _owned(state):
            state["last_active_at"] = time.time()
            _write(state)


def has_active_restore_jobs():
    from api.models import LongRunningJob
    return LongRunningJob.objects.filter(job_type=LongRunningJob.JOB_AI_RESTORE, finished=False, failed=False, cancelled=False).exists()


def _terminate_tree(state):
    root = psutil.Process(int(state["pid"]))
    children = root.children(recursive=True)
    for process in reversed(children):
        process.terminate()
    root.terminate()
    _, alive = psutil.wait_procs(children + [root], timeout=5)
    for process in alive:
        process.kill()
    _, alive = psutil.wait_procs(alive, timeout=5)
    if alive:
        raise RuntimeError("Could not stop managed ComfyUI process tree")


def maybe_shutdown_idle_comfyui(has_active_jobs_fn):
    with _lock():
        state = _read()
        minutes = int(config.load_config().get("comfyui_idle_shutdown_minutes", 10))
        if not state or minutes <= 0:
            return
        if has_active_jobs_fn():
            state["last_active_at"] = time.time()
            _write(state)
            return
        if time.time() - float(state["last_active_at"]) < minutes * 60:
            return
        if _owned(state):
            _terminate_tree(state)
        _state_path().unlink(missing_ok=True)
