"""HTTP client for talking to a local ComfyUI instance."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import requests

from api.models.long_running_job import JobCancelledError

logger = logging.getLogger(__name__)

DEFAULT_CONNECT_TIMEOUT = 5.0
DEFAULT_REQUEST_TIMEOUT = 30.0
POLL_INTERVAL_SECONDS = 2.0


class ComfyUIError(RuntimeError):
    """Raised when ComfyUI returns an error or an unexpected payload."""


def check_connection(url: str) -> dict[str, Any]:
    """Query ``/system_stats`` on ComfyUI and summarize GPU/VRAM devices."""
    base = url.rstrip("/")
    try:
        resp = requests.get(f"{base}/system_stats", timeout=DEFAULT_CONNECT_TIMEOUT)
        resp.raise_for_status()
        payload = resp.json()
    except Exception:
        return {"reachable": False, "error": "无法连接 ComfyUI，请确认已安装并启动服务，检查地址和端口", "devices": []}

    system = payload.get("system") if isinstance(payload, dict) else {}
    raw_devices = payload.get("devices") if isinstance(payload, dict) else []
    devices: list[dict[str, Any]] = []
    if isinstance(raw_devices, list):
        for dev in raw_devices:
            if not isinstance(dev, dict):
                continue
            devices.append(
                {
                    "name": str(dev.get("name") or "Unknown"),
                    "type": str(dev.get("type") or ""),
                    "vram_total": int(dev.get("vram_total") or 0),
                    "vram_free": int(dev.get("vram_free") or 0),
                }
            )
    return {
        "reachable": True,
        "comfyui_version": str((system or {}).get("comfyui_version") or ""),
        "devices": devices,
    }


def check_workflow(url: str, template: dict[str, Any]) -> None:
    try:
        response = requests.get(url.rstrip("/") + "/object_info", timeout=DEFAULT_CONNECT_TIMEOUT)
        response.raise_for_status()
        nodes = response.json()
    except (requests.RequestException, ValueError) as exc:
        raise ValueError("无法读取 ComfyUI 节点，请检查服务是否已启动") from exc
    for node in template.values():
        kind = node["class_type"]
        if kind not in nodes:
            raise ValueError(f"ComfyUI 缺少节点 {kind}")
        supplied = node.get("inputs", {})
        for key, spec in nodes[kind]["input"].get("required", {}).items():
            if key not in supplied and kind in {"VHS_LoadVideo", "VHS_VideoCombine"}:
                if key in {"custom_width", "custom_height", "pingpong", "force_size"}:
                    raise ValueError(f"{kind} 缺少参数 {key}，请检查 VHS 版本")
            if key.endswith("_name") and isinstance(spec[0], list) and isinstance(supplied.get(key), str):
                if supplied[key] not in spec[0]:
                    raise ValueError(f"{kind} 未找到所选模型 {key}")


def upload_file(
    url: str,
    local_path: Path,
    filename: str,
    subfolder: str = "lumarcade_restore",
) -> str:
    """Upload a media or mask file to ComfyUI's ``/upload/image`` endpoint."""
    base = url.rstrip("/")
    with local_path.open("rb") as fh:
        files = {"image": (filename, fh)}
        data = {"subfolder": subfolder, "overwrite": "true"}
        resp = requests.post(
            f"{base}/upload/image",
            files=files,
            data=data,
            timeout=120.0,
        )
    if not resp.ok:
        raise ComfyUIError(
            f"ComfyUI upload failed ({resp.status_code}): {resp.text[:300]}"
        )
    info = resp.json()
    name = str(info.get("name") or filename)
    sub = str(info.get("subfolder") or "").strip("/")
    return f"{sub}/{name}" if sub else name


def queue_prompt(url: str, workflow: dict[str, Any], client_id: str) -> str:
    """Submit a workflow prompt to ComfyUI and return its ``prompt_id``."""
    base = url.rstrip("/")
    resp = requests.post(
        f"{base}/prompt",
        json={"prompt": workflow, "client_id": client_id},
        timeout=DEFAULT_REQUEST_TIMEOUT,
    )
    if not resp.ok:
        raise ComfyUIError(
            f"ComfyUI prompt rejected ({resp.status_code}): {resp.text[:400]}"
        )
    data = resp.json()
    prompt_id = str(data.get("prompt_id") or "")
    if not prompt_id:
        raise ComfyUIError(f"ComfyUI did not return prompt_id: {data}")
    return prompt_id


def interrupt(url: str) -> None:
    """Best-effort request to abort the currently running ComfyUI prompt."""
    base = url.rstrip("/")
    try:
        requests.post(f"{base}/interrupt", timeout=DEFAULT_CONNECT_TIMEOUT)
    except Exception:
        logger.debug("ai_restore: failed to interrupt ComfyUI", exc_info=True)


def _extract_first_output(entry: dict[str, Any]) -> dict[str, Any] | None:
    outputs = entry.get("outputs")
    if not isinstance(outputs, dict):
        return None
    for node_output in outputs.values():
        if not isinstance(node_output, dict):
            continue
        for key in ("videos", "gifs", "images"):
            items = node_output.get(key)
            if isinstance(items, list) and items:
                first = items[0]
                if isinstance(first, dict) and first.get("filename"):
                    return first
    return None


def poll_until_done(
    url: str,
    prompt_id: str,
    timeout_seconds: int,
    *,
    job_id: str = "",
    should_cancel: Callable[[], bool] | None = None,
    on_poll: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """Poll ``/history/{prompt_id}`` until ComfyUI finishes or errors."""
    base = url.rstrip("/")
    deadline = time.monotonic() + max(10, timeout_seconds)
    failures = 0
    while time.monotonic() < deadline:
        if should_cancel and should_cancel():
            interrupt(base)
            raise JobCancelledError(job_id)

        # Retry only the idempotent history read. Never replay a queued prompt.
        try:
            resp = requests.get(
                f"{base}/history/{prompt_id}",
                timeout=min(DEFAULT_REQUEST_TIMEOUT, max(0.1, deadline - time.monotonic())),
            )
        except (requests.ConnectionError, requests.Timeout) as exc:
            failures += 1
            if failures > 3:
                raise ComfyUIError("ComfyUI 连接中断，请检查服务和原任务状态。") from exc
            time.sleep(min(2 ** (failures - 1), max(0, deadline - time.monotonic())))
            continue
        failures = 0
        if resp.ok:
            history = resp.json()
            entry = history.get(prompt_id) if isinstance(history, dict) else None
            if isinstance(entry, dict):
                status = entry.get("status")
                if isinstance(status, dict):
                    status_str = str(status.get("status_str") or "").lower()
                    if status_str == "error":
                        raise ComfyUIError(
                            f"ComfyUI execution failed: {status.get('messages') or status}"
                        )
                    if status.get("completed") or status_str == "success":
                        out = _extract_first_output(entry)
                        if out is not None:
                            return out
                        raise ComfyUIError(
                            "ComfyUI finished without any image or video output."
                        )
                out = _extract_first_output(entry)
                if out is not None:
                    return out

        if on_poll:
            on_poll()
        time.sleep(POLL_INTERVAL_SECONDS)

    interrupt(base)
    raise ComfyUIError(
        f"ComfyUI restoration timed out after {timeout_seconds} seconds."
    )


def download_output(url: str, file_info: dict[str, Any], dest_path: Path) -> Path:
    """Download a ComfyUI output artifact via ``/view`` to ``dest_path``."""
    base = url.rstrip("/")
    params = {
        "filename": str(file_info.get("filename") or ""),
        "subfolder": str(file_info.get("subfolder") or ""),
        "type": str(file_info.get("type") or "output"),
    }
    with requests.get(f"{base}/view", params=params, stream=True, timeout=180.0) as resp:
        if not resp.ok:
            raise ComfyUIError(
                f"ComfyUI output download failed ({resp.status_code}): {resp.text[:300]}"
            )
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        with dest_path.open("wb") as fh:
            for chunk in resp.iter_content(chunk_size=1024 * 256):
                if chunk:
                    fh.write(chunk)
    return dest_path
