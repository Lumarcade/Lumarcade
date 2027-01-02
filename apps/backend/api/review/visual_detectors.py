"""Lazy-loaded optional ONNX visual detectors for AIGC and NSFW with idle unload.

Models live under ``<BASE_DATA>/components/<component_id>/<binary_relpath>`` and are
downloaded on demand via ``api.optional_components``. When a model is not installed,
every call returns ``None`` cleanly without raising.
"""

from __future__ import annotations

import gc
import logging
import math
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from api.optional_components.manager import component_dir
from api.optional_components.registry import COMPONENTS
from api.runtime import heap

logger = logging.getLogger(__name__)

IDLE_UNLOAD_SECONDS = 120.0
DEFAULT_INPUT_SIZE = 224

AIGC_COMPONENT_ID = "aigc_detector"
NSFW_COMPONENT_ID = "nsfw_detector"

_lock = threading.Lock()
_sessions: dict[str, Any] = {}
_last_used: dict[str, float] = {}
_active_counts: dict[str, int] = {}


def last_used_at(component_id: str) -> float:
    with _lock:
        return _last_used.get(component_id, 0.0)


def model_path(component_id: str) -> Path | None:
    spec = COMPONENTS.get(component_id)
    if spec is None:
        return None
    candidate = component_dir(component_id) / spec.binary_relpath
    if candidate.is_file() and candidate.stat().st_size > 0:
        return candidate
    return None


def is_model_installed(component_id: str) -> bool:
    return model_path(component_id) is not None


def unload_idle_sessions(
    now_mono: float | None = None,
    *,
    idle_seconds: float = IDLE_UNLOAD_SECONDS,
) -> int:
    """Release cached ONNX sessions idle for >= idle_seconds and not in use."""
    now = now_mono if now_mono is not None else time.monotonic()
    threshold = max(0.0, float(idle_seconds))
    dropped: list[Any] = []
    with _lock:
        for cid in list(_sessions.keys()):
            if _active_counts.get(cid, 0) > 0:
                continue
            if (now - _last_used.get(cid, 0.0)) >= threshold:
                dropped.append(_sessions.pop(cid, None))
                _last_used.pop(cid, None)
    if dropped:
        removed = len(dropped)
        dropped.clear()
        gc.collect()
        heap.release_free_memory()
        logger.info("visual_detectors: unloaded %d idle ONNX session(s)", removed)
        return removed
    return 0


def unload_idle_models(
    idle_seconds: float = IDLE_UNLOAD_SECONDS,
    *,
    now_mono: float | None = None,
) -> int:
    """Release cached ONNX visual detector models when idle for >= idle_seconds."""
    return unload_idle_sessions(now_mono=now_mono, idle_seconds=idle_seconds)


def unload_all_sessions() -> None:
    dropped: list[Any] = []
    with _lock:
        dropped.extend(_sessions.values())
        _sessions.clear()
        _last_used.clear()
        _active_counts.clear()
    if dropped:
        dropped.clear()
        gc.collect()


def _get_session(component_id: str, *, _mark_active: bool = False) -> Any | None:
    path = model_path(component_id)
    if path is None:
        return None
    now = time.monotonic()
    with _lock:
        if component_id in _sessions:
            _last_used[component_id] = now
            if _mark_active:
                _active_counts[component_id] = _active_counts.get(component_id, 0) + 1
            return _sessions[component_id]
    try:
        import onnxruntime as ort

        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    except Exception:
        logger.warning("visual_detectors: failed to load %s from %s", component_id, path, exc_info=True)
        return None
    with _lock:
        if component_id not in _sessions:
            _sessions[component_id] = session
        else:
            session = _sessions[component_id]
        _last_used[component_id] = time.monotonic()
        if _mark_active:
            _active_counts[component_id] = _active_counts.get(component_id, 0) + 1
    return session


@contextmanager
def _use_session(component_id: str) -> Iterator[Any | None]:
    session = _get_session(component_id, _mark_active=True)
    if session is None:
        yield None
        return
    try:
        yield session
    finally:
        with _lock:
            remaining = _active_counts.get(component_id, 0) - 1
            if remaining > 0:
                _active_counts[component_id] = remaining
            else:
                _active_counts.pop(component_id, None)
            _last_used[component_id] = time.monotonic()


IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
VIT_MEAN = (0.5, 0.5, 0.5)
VIT_STD = (0.5, 0.5, 0.5)


def _preprocess_image(
    image_path: str,
    size: int = DEFAULT_INPUT_SIZE,
    *,
    mean: tuple[float, float, float] = IMAGENET_MEAN,
    std: tuple[float, float, float] = IMAGENET_STD,
) -> Any:
    import numpy as np
    from PIL import Image

    with Image.open(image_path) as img:
        rgb = img.convert("RGB").resize((size, size))
        arr = np.asarray(rgb, dtype=np.float32) / 255.0
    # Default ImageNet normalization (ViT models use mean/std 0.5), NCHW layout.
    mean_arr = np.array(mean, dtype=np.float32)
    std_arr = np.array(std, dtype=np.float32)
    arr = (arr - mean_arr) / std_arr
    return np.transpose(arr, (2, 0, 1))[None, ...]


def _extract_probability(outputs: Any) -> float | None:
    try:
        import numpy as np

        logits = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
        if logits.size == 0:
            return None
        if logits.size == 1:
            val = float(logits[0])
            if 0.0 <= val <= 1.0:
                return round(val, 4)
            return round(1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, val)))), 4)
        # Binary [safe/real, nsfw/ai] or multi-class logits -> probability of class 1.
        if float(logits.min()) >= 0.0 and float(logits.max()) <= 1.0 and abs(float(logits.sum()) - 1.0) < 0.05:
            return round(float(logits[1]), 4)
        shifted = logits - float(logits.max())
        exps = np.exp(shifted)
        probs = exps / float(exps.sum())
        return round(float(probs[1]), 4)
    except Exception:
        return None


def _score_single(component_id: str, image_path: str) -> float | None:
    if not image_path:
        return None
    with _use_session(component_id) as session:
        if session is None:
            return None
        try:
            inp = session.get_inputs()[0]
            if component_id == NSFW_COMPONENT_ID:
                tensor = _preprocess_image(image_path, DEFAULT_INPUT_SIZE, mean=VIT_MEAN, std=VIT_STD)
            else:
                tensor = _preprocess_image(image_path, DEFAULT_INPUT_SIZE)
            outputs = session.run(None, {inp.name: tensor})
            return _extract_probability(outputs)
        except Exception:
            logger.debug("visual_detectors: inference failed for %s on %s", component_id, image_path, exc_info=True)
            return None


def score_aigc_image(image_path: str) -> float | None:
    return _score_single(AIGC_COMPONENT_ID, image_path)


def score_nsfw_image(image_path: str) -> float | None:
    return _score_single(NSFW_COMPONENT_ID, image_path)
