"""Image watermark detection and removal (on-demand LaMa ONNX + OpenCV fast fallback).

Models live under ``<BASE_DATA>/components/watermark_remover/lama_fp32.onnx`` and are
never bundled into the ``--slim`` build. When the ONNX model is not installed, callers
automatically degrade to OpenCV Telea inpainting without raising 500 errors.

IRON RULE: ``save_cleaned_copy`` NEVER overwrites or deletes the source file.
"""

from __future__ import annotations

import base64
import gc
import io
import logging
import os
import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from api.optional_components.manager import component_dir
from api.optional_components.registry import COMPONENTS
from api.runtime import heap

logger = logging.getLogger(__name__)

WATERMARK_COMPONENT_ID = "watermark_remover"
IDLE_UNLOAD_SECONDS = 120.0
LAMA_INPUT_SIZE = 512
MAX_PREVIEW_EDGE = 1600

_SUPPORTED_SAVE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

_lock = threading.Lock()
_session: Any | None = None
_last_used: float = 0.0
_active_inferences: int = 0


def last_used_at() -> float:
    with _lock:
        return _last_used


def model_path() -> Path | None:
    spec = COMPONENTS.get(WATERMARK_COMPONENT_ID)
    if spec is None:
        return None
    candidate = component_dir(WATERMARK_COMPONENT_ID) / spec.binary_relpath
    if candidate.is_file() and candidate.stat().st_size > 0:
        return candidate
    return None


def is_lama_installed() -> bool:
    return model_path() is not None


def unload_idle_sessions(
    now_mono: float | None = None,
    *,
    idle_seconds: float = IDLE_UNLOAD_SECONDS,
) -> int:
    """Release cached LaMa ONNX session if idle for >= idle_seconds and not in use."""
    global _session, _last_used
    now = now_mono if now_mono is not None else time.monotonic()
    threshold = max(0.0, float(idle_seconds))
    dropped: Any | None = None
    with _lock:
        if _session is None or _active_inferences > 0:
            return 0
        if (now - _last_used) >= threshold:
            dropped = _session
            _session = None
            _last_used = 0.0
    if dropped is not None:
        del dropped
        gc.collect()
        heap.release_free_memory()
        logger.info("watermark: unloaded idle LaMa ONNX session")
        return 1
    return 0


def unload_idle_models(
    idle_seconds: float = IDLE_UNLOAD_SECONDS,
    *,
    now_mono: float | None = None,
) -> int:
    """Release cached LaMa ONNX model when idle for >= idle_seconds."""
    return unload_idle_sessions(now_mono=now_mono, idle_seconds=idle_seconds)


def unload_all_sessions() -> None:
    global _session, _last_used, _active_inferences
    dropped: Any | None = None
    with _lock:
        dropped = _session
        _session = None
        _last_used = 0.0
        _active_inferences = 0
    if dropped is not None:
        del dropped
        gc.collect()


def _get_session(*, _mark_active: bool = False) -> Any | None:
    global _session, _last_used, _active_inferences
    path = model_path()
    if path is None:
        return None
    now = time.monotonic()
    with _lock:
        if _session is not None:
            _last_used = now
            if _mark_active:
                _active_inferences += 1
            return _session
    try:
        import onnxruntime as ort

        sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    except Exception:
        logger.warning("watermark: failed to load LaMa ONNX from %s", path, exc_info=True)
        return None
    with _lock:
        if _session is None:
            _session = sess
        else:
            sess = _session
        _last_used = time.monotonic()
        if _mark_active:
            _active_inferences += 1
    return sess


@contextmanager
def _use_session() -> Iterator[Any | None]:
    global _last_used, _active_inferences
    session = _get_session(_mark_active=True)
    if session is None:
        yield None
        return
    try:
        yield session
    finally:
        with _lock:
            _active_inferences = max(0, _active_inferences - 1)
            _last_used = time.monotonic()


def detect_watermark_regions(image_path: str) -> dict[str, Any]:
    """Detect candidate text/logo watermark regions near the 4 corners and bottom edge."""
    import cv2

    with Image.open(image_path) as img:
        rgb = img.convert("RGB")
        width, height = rgb.size
        arr = np.asarray(rgb, dtype=np.uint8)

    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    total_area = max(1.0, float(width * height))

    cw = max(24, int(width * 0.28))
    ch = max(20, int(height * 0.16))
    bcw = max(40, int(width * 0.40))
    bch = max(18, int(height * 0.10))

    rois = [
        ("top_left", 0, 0, cw, ch),
        ("top_right", max(0, width - cw), 0, width, ch),
        ("bottom_left", 0, max(0, height - ch), cw, height),
        ("bottom_right", max(0, width - cw), max(0, height - ch), width, height),
        ("bottom_center", max(0, (width - bcw) // 2), max(0, height - bch), min(width, (width + bcw) // 2), height),
    ]

    regions: list[dict[str, Any]] = []
    kernel_w = max(7, min(25, width // 60))
    kernel_h = max(3, min(11, height // 120))
    morph_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kernel_w, kernel_h))

    for corner_name, x0, y0, x1, y1 in rois:
        roi = gray[y0:y1, x0:x1]
        if roi.size == 0 or roi.shape[0] < 8 or roi.shape[1] < 8:
            continue

        edges = cv2.Canny(roi, 60, 180)
        edge_density = float(np.count_nonzero(edges)) / float(edges.size)
        if edge_density < 0.01:
            continue

        dilated = cv2.dilate(edges, morph_kernel, iterations=1)
        contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        best_box: tuple[int, int, int, int, float] | None = None
        for cnt in contours:
            bx, by, bw, bh = cv2.boundingRect(cnt)
            box_area = float(bw * bh)
            area_frac = box_area / total_area
            if area_frac < 0.001 or area_frac > 0.12:
                continue
            aspect = float(bw) / max(1.0, float(bh))
            if aspect < 0.5 or aspect > 16.0:
                continue
            sub_edges = edges[by : by + bh, bx : bx + bw]
            sub_density = float(np.count_nonzero(sub_edges)) / max(1.0, float(sub_edges.size))
            if sub_density < 0.04:
                continue
            score = min(0.95, round(0.4 + sub_density * 2.5, 3))
            if best_box is None or score > best_box[4]:
                best_box = (x0 + bx, y0 + by, bw, bh, score)

        if best_box is not None:
            rx, ry, rw, rh, score = best_box
            # Add a small safety margin around detected text/logo.
            pad_x = max(4, int(rw * 0.06))
            pad_y = max(3, int(rh * 0.10))
            nx0 = max(0, rx - pad_x)
            ny0 = max(0, ry - pad_y)
            nx1 = min(width, rx + rw + pad_x)
            ny1 = min(height, ry + rh + pad_y)
            regions.append(
                {
                    "x": round(nx0 / width, 4),
                    "y": round(ny0 / height, 4),
                    "w": round((nx1 - nx0) / width, 4),
                    "h": round((ny1 - ny0) / height, 4),
                    "confidence": score,
                    "corner": corner_name,
                }
            )

    return {
        "regions": regions,
        "image_width": width,
        "image_height": height,
        "lama_installed": is_lama_installed(),
    }


def _decode_mask_png(mask_png_base64: str, width: int, height: int) -> np.ndarray:
    import cv2

    raw = mask_png_base64.strip()
    if "," in raw and raw.lower().startswith("data:"):
        raw = raw.split(",", 1)[1]
    payload = base64.b64decode(raw)
    with Image.open(io.BytesIO(payload)) as img:
        if img.mode in ("RGBA", "LA"):
            alpha = np.asarray(img.getchannel("A"), dtype=np.uint8)
            gray = np.asarray(img.convert("L"), dtype=np.uint8)
            combined = np.where((alpha > 16) & (gray > 0), 255, np.where(alpha > 16, 255, 0)).astype(np.uint8)
        else:
            gray = np.asarray(img.convert("L"), dtype=np.uint8)
            combined = np.where(gray > 16, 255, 0).astype(np.uint8)

    if combined.shape[1] != width or combined.shape[0] != height:
        combined = cv2.resize(combined, (width, height), interpolation=cv2.INTER_NEAREST)
    return np.where(combined > 0, 255, 0).astype(np.uint8)


def build_mask(
    width: int,
    height: int,
    mask_png_base64: str | None = None,
    regions: list[dict[str, Any]] | None = None,
) -> np.ndarray:
    """Combine optional drawn PNG mask and normalized region boxes into a uint8 mask."""
    import cv2

    mask = np.zeros((height, width), dtype=np.uint8)
    if mask_png_base64:
        mask = np.maximum(mask, _decode_mask_png(mask_png_base64, width, height))

    if regions:
        for reg in regions:
            if not isinstance(reg, dict):
                continue
            try:
                rx = float(reg.get("x", 0.0))
                ry = float(reg.get("y", 0.0))
                rw = float(reg.get("w", 0.0))
                rh = float(reg.get("h", 0.0))
            except (TypeError, ValueError):
                continue
            if rw <= 0 or rh <= 0:
                continue
            x0 = max(0, min(width - 1, int(round(rx * width))))
            y0 = max(0, min(height - 1, int(round(ry * height))))
            x1 = max(x0 + 1, min(width, int(round((rx + rw) * width))))
            y1 = max(y0 + 1, min(height, int(round((ry + rh) * height))))
            cv2.rectangle(mask, (x0, y0), (x1, y1), 255, thickness=-1)

    if int(np.count_nonzero(mask)) == 0:
        raise ValueError("Empty watermark mask.")

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    return cv2.dilate(mask, kernel, iterations=1)


def _run_lama_onnx(rgb: np.ndarray, mask_u8: np.ndarray, session: Any) -> np.ndarray:
    import cv2

    orig_h, orig_w = rgb.shape[:2]
    img_in = cv2.resize(rgb, (LAMA_INPUT_SIZE, LAMA_INPUT_SIZE), interpolation=cv2.INTER_AREA)
    mask_in = cv2.resize(mask_u8, (LAMA_INPUT_SIZE, LAMA_INPUT_SIZE), interpolation=cv2.INTER_NEAREST)
    mask_bin = (mask_in > 0).astype(np.float32)

    img_tensor = (img_in.astype(np.float32) / 255.0).transpose(2, 0, 1)[None, ...]
    mask_tensor = mask_bin[None, None, ...]

    input_names = [inp.name for inp in session.get_inputs()]
    feeds = {
        input_names[0]: img_tensor,
        input_names[1]: mask_tensor,
    }
    outputs = session.run(None, feeds)
    pred = np.asarray(outputs[0], dtype=np.float32)[0]
    if pred.shape[0] == 3:
        pred = pred.transpose(1, 2, 0)
    # Handle models returning [0..255] or [0..1]
    if float(pred.max()) <= 1.5:
        pred = pred * 255.0
    pred_u8 = np.clip(pred, 0, 255).astype(np.uint8)
    restored = cv2.resize(pred_u8, (orig_w, orig_h), interpolation=cv2.INTER_CUBIC)

    # Composite ONLY over the masked area with soft edges so unmasked pixels remain intact.
    alpha = cv2.GaussianBlur((mask_u8 > 0).astype(np.float32), (7, 7), 0)[..., None]
    blended = restored.astype(np.float32) * alpha + rgb.astype(np.float32) * (1.0 - alpha)
    return np.clip(blended, 0, 255).astype(np.uint8)


def inpaint_image(
    image_path: str,
    mask_u8: np.ndarray,
    mode: str = "auto",
) -> tuple[Image.Image, str, str | None]:
    """Inpaint masked region using LaMa ONNX when available, else OpenCV Telea."""
    import cv2

    with Image.open(image_path) as img:
        rgb = np.asarray(img.convert("RGB"), dtype=np.uint8)

    if mask_u8.shape[0] != rgb.shape[0] or mask_u8.shape[1] != rgb.shape[1]:
        mask_u8 = cv2.resize(mask_u8, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_NEAREST)

    if mode in ("auto", "lama"):
        with _use_session() as session:
            if session is not None:
                try:
                    out_rgb = _run_lama_onnx(rgb, mask_u8, session)
                    return Image.fromarray(out_rgb, mode="RGB"), "lama_onnx", None
                except Exception as exc:
                    logger.warning("watermark: LaMa inference failed, falling back to OpenCV", exc_info=True)
                    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
                    repaired = cv2.inpaint(bgr, mask_u8, 5, cv2.INPAINT_TELEA)
                    return Image.fromarray(cv2.cvtColor(repaired, cv2.COLOR_BGR2RGB), mode="RGB"), "opencv_fast", str(exc)
        reason = "model_not_installed"
    else:
        reason = None

    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    repaired = cv2.inpaint(bgr, mask_u8, 5, cv2.INPAINT_TELEA)
    return Image.fromarray(cv2.cvtColor(repaired, cv2.COLOR_BGR2RGB), mode="RGB"), "opencv_fast", reason


def encode_preview_data_url(image: Image.Image) -> str:
    preview = image.copy()
    if max(preview.size) > MAX_PREVIEW_EDGE:
        preview.thumbnail((MAX_PREVIEW_EDGE, MAX_PREVIEW_EDGE), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    preview.save(buf, format="JPEG", quality=88)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def choose_clean_output_path(user: Any, source_path: Path) -> Path:
    """Pick a unique non-destructive copy path beside ``source_path``."""
    ext = source_path.suffix.lower()
    if ext not in _SUPPORTED_SAVE_EXTS:
        ext = ".jpg"

    preferred_dir = source_path.parent
    if preferred_dir.exists() and os.access(preferred_dir, os.W_OK):
        target_dir = preferred_dir
    else:
        scan_dir = getattr(user, "scan_directory", None) or str(source_path.parent)
        target_dir = Path(scan_dir) / "Watermark_Cleaned"
        target_dir.mkdir(parents=True, exist_ok=True)

    candidate = target_dir / f"{source_path.stem}_clean{ext}"
    counter = 2
    while candidate.exists():
        candidate = target_dir / f"{source_path.stem}_clean_{counter}{ext}"
        counter += 1
    return candidate


def save_cleaned_copy(user: Any, photo: Any, cleaned_rgb: Image.Image) -> tuple[Path, Any | None]:
    """Save the cleaned image as a brand-new sibling copy and register it in the library.

    NEVER modifies or deletes the original file.
    """
    src_path = Path(photo.main_file.path)
    out_path = choose_clean_output_path(user, src_path)

    ext = out_path.suffix.lower()
    if ext in (".jpg", ".jpeg"):
        cleaned_rgb.save(out_path, format="JPEG", quality=95)
    elif ext == ".png":
        cleaned_rgb.save(out_path, format="PNG")
    elif ext == ".webp":
        cleaned_rgb.save(out_path, format="WEBP", quality=95)
    else:
        cleaned_rgb.save(out_path, format="JPEG", quality=95)

    new_photo = None
    try:
        from api.directory_watcher.file_handlers import create_new_image, process_uploaded_photo

        new_photo = create_new_image(user, str(out_path))
        if new_photo is not None:
            try:
                process_uploaded_photo(new_photo, str(out_path), uuid.uuid4())
            except Exception:
                logger.warning("watermark: metadata/thumbnail post-processing deferred for %s", out_path, exc_info=True)
    except Exception:
        logger.warning("watermark: failed to register cleaned copy %s in DB", out_path, exc_info=True)

    return out_path, new_photo
