"""Native SCM supervisor for the same standalone binary. No desktop or pywin32."""

from __future__ import annotations

import ctypes
import os
import sqlite3
import subprocess
import sys
import threading
from contextlib import closing, contextmanager
from pathlib import Path

from librephotos.recovery import DATABASE, PENDING

NAME = "Lumarcade"
STOP, INTERROGATE, SHUTDOWN, PRESHUTDOWN = 1, 4, 5, 15
STOPPED, START_PENDING, STOP_PENDING, RUNNING = 1, 2, 3, 4
SERVICE_WIN32_OWN_PROCESS = 0x10
ACCEPT_CONTROLS = 0x1 | 0x4 | 0x100
ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 1
ACTIONS = ("install", "uninstall", "start", "stop", "status", "dispatch")


def add_options(parser, default_private):
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--private-port", type=int, default=default_private)
    parser.add_argument("--prevent-sleep", action="store_true")


def command(binary, args, *, worker=False):
    if not args.data_dir or not Path(args.data_dir).is_absolute():
        raise ValueError("Specify an absolute --data-dir before windows-service")
    cmd = [binary, "--data-dir", args.data_dir]
    if args.photos:
        if not Path(args.photos).is_absolute():
            raise ValueError("--photos must be absolute")
        cmd.extend(["--photos", args.photos])
    cmd.extend(["run", "--silent"] if worker else ["windows-service", "dispatch"])
    cmd.extend(
        [
            "--host",
            args.host,
            "--port",
            str(args.port),
            "--private-port",
            str(args.private_port),
        ]
    )
    if args.prevent_sleep:
        cmd.append("--prevent-sleep")
    return cmd


def manage(binary, args):
    """Use argument vectors only. Do not edit scheduled tasks or store credentials."""
    if sys.platform != "win32" or not binary:
        raise SystemExit("Use the Windows standalone executable")
    if args.action == "dispatch":
        dispatch(command(binary, args, worker=True), Path(args.data_dir))
        return
    if args.action == "install":
        cmd = command(binary, args)
        probe = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                r"$ErrorActionPreference='Stop'; $tasks=Get-ScheduledTask; "
                r"if ($tasks | Where-Object { $_.TaskName -eq 'LibrePhotos' -and $_.State -ne 'Disabled' }) {exit 2}",
            ],
            check=False,
        )
        if probe.returncode == 2:
            raise SystemExit(
                r"检测到已启用的 \LibrePhotos 计划任务。请先停用旧任务并退出旧实例，再安装服务。"
            )
        if probe.returncode:
            raise SystemExit("Cannot check scheduled tasks. Installation cancelled.")
        subprocess.run(
            [
                "sc.exe",
                "create",
                NAME,
                "binPath=",
                subprocess.list2cmdline(cmd),
                "start=",
                "delayed-auto",
                "obj=",
                "NT SERVICE\\" + NAME,
            ],
            check=True,
        )
        subprocess.run(
            [
                "sc.exe",
                "failure",
                NAME,
                "reset=",
                "86400",
                "actions=",
                "restart/10000/restart/30000/restart/60000",
            ],
            check=True,
        )
        subprocess.run(["sc.exe", "failureflag", NAME, "1"], check=True)
    elif args.action == "uninstall":
        subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$ErrorActionPreference='Stop'; Stop-Service -Name Lumarcade",
            ],
            check=True,
        )
        subprocess.run(["sc.exe", "delete", NAME], check=True)
    else:
        action = "query" if args.action == "status" else args.action
        subprocess.run(["sc.exe", action, NAME], check=True)


@contextmanager
def awake(enabled, setter=None):
    if enabled and sys.platform == "win32":
        setter = setter or ctypes.windll.kernel32.SetThreadExecutionState
        if not setter(ES_CONTINUOUS | ES_SYSTEM_REQUIRED):
            print("Sleep prevention unavailable", flush=True)
        try:
            yield
        finally:
            setter(ES_CONTINUOUS)
    else:
        yield


def flush_database(root):
    from django.db import connections

    connections.close_all()
    try:
        with closing(
            sqlite3.connect(
                (root / DATABASE).as_uri() + "?mode=rw", uri=True, timeout=3
            )
        ) as db:
            db.execute("PRAGMA wal_checkpoint(PASSIVE)")
    except sqlite3.Error:
        # The WAL remains authoritative if a reader still holds it.
        print("SQLite checkpoint deferred", flush=True)


def monitor_parent(root, startup, finished, parent):
    import psutil

    marker = root / f"service-stop-{parent}"
    while not finished.wait(0.5):
        if marker.exists() or not psutil.pid_exists(parent):
            startup.quit()
            return


def supervise(cmd, root, stop, report):
    """Keep SCM connected across a recovery restart. SCM handles unexpected exits."""
    marker = root / f"service-stop-{os.getpid()}"
    marker.unlink(missing_ok=True)
    try:
        while not stop.is_set():
            child = subprocess.Popen(
                cmd,
                cwd=Path(cmd[0]).parent,
                env={**os.environ, "LUMARCADE_SUPERVISOR": str(os.getpid())},
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            report(RUNNING)
            while child.poll() is None:
                if stop.wait(0.5):
                    report(STOP_PENDING)
                    marker.touch()
                    while child.poll() is None:
                        try:
                            child.wait(timeout=3)
                        except subprocess.TimeoutExpired:
                            report(STOP_PENDING)
                    return 0
            if not stop.is_set() and (
                child.returncode or not (root / PENDING).exists()
            ):
                return 1067
        return 0
    finally:
        marker.unlink(missing_ok=True)


def dispatch(cmd, root):
    from ctypes import wintypes as w

    api = ctypes.WinDLL("advapi32", use_last_error=True)
    main_type = ctypes.WINFUNCTYPE(None, w.DWORD, ctypes.POINTER(w.LPWSTR))
    handler_type = ctypes.WINFUNCTYPE(w.DWORD, w.DWORD, w.DWORD, w.LPVOID, w.LPVOID)

    class Entry(ctypes.Structure):
        _fields_ = [("name", w.LPWSTR), ("main", main_type)]

    class Status(ctypes.Structure):
        _fields_ = [
            (field, w.DWORD)
            for field in (
                "kind",
                "state",
                "accepted",
                "error",
                "specific",
                "checkpoint",
                "hint",
            )
        ]

    api.RegisterServiceCtrlHandlerExW.argtypes = [w.LPCWSTR, handler_type, w.LPVOID]
    api.RegisterServiceCtrlHandlerExW.restype = w.HANDLE
    api.SetServiceStatus.argtypes = [w.HANDLE, ctypes.POINTER(Status)]
    api.SetServiceStatus.restype = w.BOOL
    api.StartServiceCtrlDispatcherW.argtypes = [ctypes.POINTER(Entry)]
    api.StartServiceCtrlDispatcherW.restype = w.BOOL
    stopping = threading.Event()

    @handler_type
    def handler(control, event_type, data, context):
        if control in (STOP, SHUTDOWN, PRESHUTDOWN):
            stopping.set()
            return 0
        return 0 if control == INTERROGATE else 120

    @main_type
    def service_main(argc, argv):
        handle = api.RegisterServiceCtrlHandlerExW(NAME, handler, None)
        if not handle:
            return
        checkpoint = 0

        def report(state, error=0):
            nonlocal checkpoint
            pending = state in (START_PENDING, STOP_PENDING)
            checkpoint = checkpoint + 1 if pending else 0
            status = Status(
                SERVICE_WIN32_OWN_PROCESS,
                state,
                ACCEPT_CONTROLS if state == RUNNING else 0,
                error,
                0,
                checkpoint,
                30000 if pending else 0,
            )
            if not api.SetServiceStatus(handle, ctypes.byref(status)):
                raise ctypes.WinError(ctypes.get_last_error())

        result = 1067
        try:
            report(START_PENDING)
            result = supervise(cmd, root, stopping, report)
        finally:
            report(STOPPED, result)

    entries = (Entry * 2)(Entry(NAME, service_main), Entry())
    if not api.StartServiceCtrlDispatcherW(entries):
        raise ctypes.WinError(ctypes.get_last_error())
