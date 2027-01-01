"""Thread-safe on-demand downloader and status manager for optional components."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import threading
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import requests
from django.conf import settings

from api.ai_restore import comfyui_client, config as ai_restore_config
from api.optional_components.registry import COMPONENTS, ComponentSpec

CHUNK_SIZE = 65536


@dataclass
class _DownloadState:
    status: str = "not_installed"  # downloading | verifying | installed | error | cancelled
    downloaded_bytes: int = 0
    total_bytes: int = 0
    error: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event)


# A repeated install reads the current status while holding the state lock.
_lock = threading.RLock()
_states: dict[str, _DownloadState] = {}


def components_root() -> Path:
    return Path(settings.BASE_DATA) / "components"


def component_dir(component_id: str) -> Path:
    return components_root() / component_id


def _has_comfyui_local_config(spec: ComponentSpec) -> tuple[bool, str | None]:
    cfg_path = ai_restore_config._config_path()
    try:
        if cfg_path.is_file():
            raw = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                configured_url = str(raw.get("comfyui_url") or "").strip()
                has_workflow = bool(str(raw.get("workflow_json") or "").strip())
                if bool(raw.get("enabled")) or bool(configured_url) or has_workflow:
                    return True, configured_url or None
    except Exception:
        pass
    target = component_dir(spec.id) / spec.binary_relpath
    if target.is_file() and target.stat().st_size > 0:
        return True, str(target)
    return False, None


def _resolve_disk_status(spec: ComponentSpec) -> tuple[str, str | None]:
    if spec.id == "comfyui":
        cfg = ai_restore_config.load_config()
        url = str(cfg.get("comfyui_url") or "")
        if url:
            try:
                res = comfyui_client.check_connection(url)
                if res.get("reachable"):
                    return "installed", url
            except Exception:
                pass
        configured, configured_target = _has_comfyui_local_config(spec)
        if configured:
            return "configured_offline", configured_target
        return "not_installed", None

    target = component_dir(spec.id) / spec.binary_relpath
    if target.is_file() and target.stat().st_size > 0:
        return "installed", str(target)
    return "not_installed", None


def get_component_status(component_id: str) -> dict[str, Any]:
    if component_id not in COMPONENTS:
        raise KeyError(f"Unknown component: {component_id}")
    spec = COMPONENTS[component_id]

    with _lock:
        active = _states.get(component_id)
        if active is not None and active.status in ("downloading", "verifying", "error", "cancelled"):
            total = active.total_bytes
            percent = int((active.downloaded_bytes / total) * 100) if total > 0 else 0
            return {
                "id": spec.id,
                "name": spec.name,
                "description": spec.description,
                "source_url": spec.source_url,
                "estimated_size_mb": spec.estimated_size_mb,
                "kind": spec.kind,
                "status": active.status,
                "downloaded_bytes": active.downloaded_bytes,
                "total_bytes": total,
                "percent": min(100, percent),
                "installed_path": None,
                "error": active.error,
            }

    disk_status, installed_path = _resolve_disk_status(spec)
    return {
        "id": spec.id,
        "name": spec.name,
        "description": spec.description,
        "source_url": spec.source_url,
        "estimated_size_mb": spec.estimated_size_mb,
        "kind": spec.kind,
        "status": disk_status,
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "percent": 100 if disk_status == "installed" else 0,
        "installed_path": installed_path,
        "error": None,
    }


def list_components() -> list[dict[str, Any]]:
    from api.ai_restore.comfyui_launcher import launcher_status
    components = [get_component_status(cid) for cid in COMPONENTS]
    for component in components:
        if component["id"] == "comfyui":
            component.update(launcher_status())
    return components


def _resolve_download_url(spec: ComponentSpec, override: str | None) -> str:
    if override:
        return override
    env_key = f"LUMARCADE_COMPONENT_URL_{spec.id.upper()}"
    return os.environ.get(env_key) or spec.source_url


def _resolve_expected_sha256(spec: ComponentSpec, override: str | None) -> str | None:
    if spec.id == "portrait_landmarks":
        from .registry import LANDMARK_SHA256

        return LANDMARK_SHA256
    if spec.id == "nsfw_detector":
        from .registry import NSFW_DETECTOR_SHA256

        return NSFW_DETECTOR_SHA256
    if override:
        return override.lower().strip()
    env_key = f"LUMARCADE_COMPONENT_SHA256_{spec.id.upper()}"
    val = os.environ.get(env_key)
    return val.lower().strip() if val else None


def _run_download(
    spec: ComponentSpec,
    state: _DownloadState,
    url: str,
    expected_sha256: str | None,
) -> None:
    target_dir = component_dir(spec.id)
    target_dir.mkdir(parents=True, exist_ok=True)
    part_path = target_dir / f"{spec.id}.part"
    final_path = target_dir / spec.binary_relpath

    try:
        if spec.kind == "service" and url == spec.source_url:
            # For ComfyUI without a direct archive mirror, verify local ComfyUI reachability.
            cfg = ai_restore_config.load_config()
            res = comfyui_client.check_connection(str(cfg.get("comfyui_url") or "http://127.0.0.1:8188"))
            if res.get("reachable"):
                final_path.write_text('{"ready": true}\n', encoding="utf-8")
                with _lock:
                    state.status = "installed"
                return
            raise RuntimeError("comfyui_unreachable")

        with requests.get(url, stream=True, timeout=30) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("Content-Length") or 0)
            with _lock:
                state.total_bytes = total

            hasher = hashlib.sha256()
            with part_path.open("wb") as fh:
                for chunk in resp.iter_content(chunk_size=CHUNK_SIZE):
                    if state.cancel_event.is_set():
                        raise InterruptedError("cancelled")
                    if not chunk:
                        continue
                    fh.write(chunk)
                    hasher.update(chunk)
                    with _lock:
                        state.downloaded_bytes += len(chunk)

        if state.cancel_event.is_set():
            raise InterruptedError("cancelled")

        with _lock:
            state.status = "verifying"

        if expected_sha256:
            actual = hasher.hexdigest().lower()
            if actual != expected_sha256:
                raise ValueError(f"Checksum mismatch: expected {expected_sha256}, got {actual}")

        if url.lower().endswith(".zip"):
            with zipfile.ZipFile(part_path, "r") as zf:
                zf.extractall(target_dir)
            part_path.unlink(missing_ok=True)
            if not final_path.exists():
                final_path.write_text('{"ready": true}\n', encoding="utf-8")
        else:
            part_path.replace(final_path)

        with _lock:
            state.status = "installed"
    except InterruptedError:
        part_path.unlink(missing_ok=True)
        with _lock:
            state.status = "cancelled"
            state.error = None
    except Exception as exc:
        part_path.unlink(missing_ok=True)
        with _lock:
            state.status = "error"
            state.error = str(exc)


def start_install(
    component_id: str,
    source_url_override: str | None = None,
    expected_sha256: str | None = None,
    sync: bool = False,
) -> dict[str, Any]:
    if component_id not in COMPONENTS:
        raise KeyError(f"Unknown component: {component_id}")
    spec = COMPONENTS[component_id]

    with _lock:
        existing = _states.get(component_id)
        if existing is not None and existing.status in ("downloading", "verifying"):
            return get_component_status(component_id)
        state = _DownloadState(status="downloading")
        _states[component_id] = state

    url = _resolve_download_url(spec, source_url_override)
    sha = _resolve_expected_sha256(spec, expected_sha256)

    if sync:
        _run_download(spec, state, url, sha)
    else:
        thread = threading.Thread(
            target=_run_download,
            args=(spec, state, url, sha),
            daemon=True,
            name=f"install-{component_id}",
        )
        thread.start()

    return get_component_status(component_id)


def cancel_install(component_id: str) -> dict[str, Any]:
    if component_id not in COMPONENTS:
        raise KeyError(f"Unknown component: {component_id}")
    with _lock:
        state = _states.get(component_id)
        if state is not None and state.status in ("downloading", "verifying"):
            state.cancel_event.set()
            state.status = "cancelled"
    return get_component_status(component_id)


def uninstall_component(component_id: str) -> dict[str, Any]:
    if component_id not in COMPONENTS:
        raise KeyError(f"Unknown component: {component_id}")
    with _lock:
        state = _states.pop(component_id, None)
        if state is not None:
            state.cancel_event.set()
    target_dir = component_dir(component_id)
    if target_dir.exists():
        shutil.rmtree(target_dir, ignore_errors=True)
    return get_component_status(component_id)
