"""Configuration persistence for optional ComfyUI AI restoration."""

from __future__ import annotations

import copy
import json
import logging
import os
import threading
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from django.conf import settings

logger = logging.getLogger(__name__)

CONFIG_FILENAME = "ai_restore_config.json"
ALLOWED_RESOLUTIONS = (512, 768)

# Built-in ComfyUI API-format workflow template designed for LTX-Video temporal
# region restoration. Users can customize or replace this JSON in Admin Settings
# while keeping placeholder tokens such as {{INPUT_MEDIA}}, {{MASK_IMAGE}},
# {{PROMPT}}, {{NEGATIVE_PROMPT}}, {{WIDTH}}, {{HEIGHT}}, {{FRAMES}}, {{FPS}},
# {{SEED}}, {{BOX_X}}, {{BOX_Y}}, {{BOX_W}}, {{BOX_H}}.
DEFAULT_WORKFLOW_TEMPLATE: dict[str, Any] = {
    "1": {
        "class_type": "VHS_LoadVideo",
        "inputs": {
            "video": "{{INPUT_MEDIA}}",
            "force_rate": "{{FPS}}",
            "custom_width": 0,
            "custom_height": 0,
            "frame_load_cap": "{{FRAMES}}",
            "skip_first_frames": 0,
            "select_every_nth": 1,
        },
        "_meta": {"title": "Load Input Clip"},
    },
    "2": {
        "class_type": "LoadImage",
        "inputs": {
            "image": "{{MASK_IMAGE}}",
        },
        "_meta": {"title": "Load Region Mask"},
    },
    "3": {
        "class_type": "ImageToMask",
        "inputs": {
            "image": ["2", 0],
            "channel": "red",
        },
        "_meta": {"title": "Mask From Alpha/Luma"},
    },
    "4": {
        "class_type": "CheckpointLoaderSimple",
        "inputs": {
            "ckpt_name": "ltx-video-2b-v0.9.5.safetensors",
        },
        "_meta": {"title": "Load LTX-Video Checkpoint"},
    },
    "5": {
        "class_type": "CLIPLoader",
        "inputs": {
            "clip_name": "t5xxl_fp8_e4m3fn.safetensors",
            "type": "ltxv",
        },
        "_meta": {"title": "Load T5 Text Encoder"},
    },
    "6": {
        "class_type": "CLIPTextEncode",
        "inputs": {
            "text": "{{PROMPT}}",
            "clip": ["5", 0],
        },
        "_meta": {"title": "Positive Prompt"},
    },
    "7": {
        "class_type": "CLIPTextEncode",
        "inputs": {
            "text": "{{NEGATIVE_PROMPT}}",
            "clip": ["5", 0],
        },
        "_meta": {"title": "Negative Prompt"},
    },
    "8": {
        "class_type": "LTXVConditioning",
        "inputs": {
            "positive": ["6", 0],
            "negative": ["7", 0],
            "frame_rate": "{{FPS}}",
        },
        "_meta": {"title": "LTXV Conditioning"},
    },
    "9": {
        "class_type": "VAEEncode",
        "inputs": {
            "pixels": ["1", 0],
            "vae": ["4", 2],
        },
        "_meta": {"title": "VAE Encode Clip"},
    },
    "10": {
        "class_type": "SetLatentNoiseMask",
        "inputs": {
            "samples": ["9", 0],
            "mask": ["3", 0],
        },
        "_meta": {"title": "Apply Region Mask"},
    },
    "11": {
        "class_type": "KSampler",
        "inputs": {
            "model": ["4", 0],
            "positive": ["8", 0],
            "negative": ["8", 1],
            "latent_image": ["10", 0],
            "seed": "{{SEED}}",
            "steps": 24,
            "cfg": 3.5,
            "sampler_name": "euler",
            "scheduler": "normal",
            "denoise": 0.65,
        },
        "_meta": {"title": "LTXV Temporal Restore Sampler"},
    },
    "12": {
        "class_type": "VAEDecode",
        "inputs": {
            "samples": ["11", 0],
            "vae": ["4", 2],
        },
        "_meta": {"title": "VAE Decode"},
    },
    "13": {
        "class_type": "VHS_VideoCombine",
        "inputs": {
            "images": ["12", 0],
            "frame_rate": "{{FPS}}",
            "loop_count": 0,
            "filename_prefix": "lumarcade_restored",
            "format": "video/h264-mp4",
            "pingpong": False,
            "save_output": True,
        },
        "_meta": {"title": "Save Restored Video"},
    },
}

_lock = threading.Lock()


def _config_path() -> Path:
    return Path(settings.BASE_DATA) / CONFIG_FILENAME


def _default_config() -> dict[str, Any]:
    return {
        "enabled": False,
        "comfyui_url": "http://127.0.0.1:8188",
        "comfyui_launch_path": "",
        "comfyui_idle_shutdown_minutes": 10,
        "default_resolution": 512,
        "default_frames": 121,
        "default_fps": 24,
        "default_prompt": "restore fine natural details, sharp focus, consistent lighting and motion",
        "default_negative_prompt": "blurry, mosaic, pixelation, compression artifacts, distortion, flicker",
        "timeout_seconds": 600,
        "workflow_json": "",
    }


def validate_comfyui_url(raw_url: str) -> str:
    url = str(raw_url or "").strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("ComfyUI URL must start with http:// or https:// and include a host.")
    return url


def load_config(*, use_environment: bool = True) -> dict[str, Any]:
    base = _default_config()
    path = _config_path()
    try:
        if path.exists():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key in base:
                    if key in raw and raw[key] is not None:
                        base[key] = raw[key]
    except Exception:
        logger.debug("ai_restore: could not read config, using defaults", exc_info=True)
    if use_environment:
        base["comfyui_launch_path"] = os.environ.get("LUMARCADE_COMFYUI_LAUNCH_PATH", base["comfyui_launch_path"])
    return base


def _save_config(cfg: dict[str, Any]) -> None:
    path = _config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        previous = path.read_bytes()
        original = json.loads(previous.decode("utf-8"))
        if not isinstance(original, dict) or original.get("_schema", 1) != 1:
            raise ValueError("配置版本不受支持，已保留原文件")
        backup = path.with_suffix(".json.bak")
        staging = backup.with_suffix(".bak.tmp")
        staging.write_bytes(previous)
        os.replace(staging, backup)
        cfg = {**original, **cfg}
    cfg = {**cfg, "_schema": 1}
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def get_effective_workflow(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    config = cfg or load_config()
    raw = str(config.get("workflow_json") or "").strip()
    if not raw:
        return copy.deepcopy(DEFAULT_WORKFLOW_TEMPLATE)
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Workflow JSON must be a JSON object.")
    return parsed


def get_public_config() -> dict[str, Any]:
    with _lock:
        cfg = load_config()
    return {
        "enabled": bool(cfg["enabled"]),
        "default_resolution": int(cfg["default_resolution"]),
        "default_frames": int(cfg["default_frames"]),
        "default_fps": int(cfg["default_fps"]),
        "default_prompt": str(cfg["default_prompt"]),
        "default_negative_prompt": str(cfg["default_negative_prompt"]),
    }


def get_admin_config() -> dict[str, Any]:
    with _lock:
        cfg = load_config()
    from api.ai_restore.comfyui_launcher import launcher_status
    return {
        **cfg,
        **launcher_status(),
        "default_workflow_template": json.dumps(
            DEFAULT_WORKFLOW_TEMPLATE, ensure_ascii=False, indent=2
        ),
    }


def update_config(patch: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        cfg = load_config(use_environment=False)
        if "enabled" in patch:
            cfg["enabled"] = bool(patch["enabled"])
        if "comfyui_url" in patch:
            cfg["comfyui_url"] = validate_comfyui_url(str(patch["comfyui_url"]))
        if "comfyui_launch_path" in patch:
            cfg["comfyui_launch_path"] = str(patch["comfyui_launch_path"] or "").strip()
        if "comfyui_idle_shutdown_minutes" in patch:
            cfg["comfyui_idle_shutdown_minutes"] = max(0, int(patch["comfyui_idle_shutdown_minutes"]))
        if "default_resolution" in patch:
            res = int(patch["default_resolution"])
            if res not in ALLOWED_RESOLUTIONS:
                raise ValueError(f"default_resolution must be one of {ALLOWED_RESOLUTIONS}.")
            cfg["default_resolution"] = res
        if "default_frames" in patch:
            cfg["default_frames"] = max(1, min(241, int(patch["default_frames"])))
        if "default_fps" in patch:
            cfg["default_fps"] = max(1, min(60, int(patch["default_fps"])))
        if "default_prompt" in patch:
            cfg["default_prompt"] = str(patch["default_prompt"]).strip()
        if "default_negative_prompt" in patch:
            cfg["default_negative_prompt"] = str(patch["default_negative_prompt"]).strip()
        if "timeout_seconds" in patch:
            cfg["timeout_seconds"] = max(30, min(3600, int(patch["timeout_seconds"])))
        if "workflow_json" in patch:
            raw_wf = str(patch["workflow_json"] or "").strip()
            if raw_wf:
                try:
                    parsed = json.loads(raw_wf)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"Invalid workflow JSON: {exc}") from exc
                if not isinstance(parsed, dict):
                    raise ValueError("Workflow JSON must be a JSON object.")
            cfg["workflow_json"] = raw_wf
        _save_config(cfg)
    return get_admin_config()
