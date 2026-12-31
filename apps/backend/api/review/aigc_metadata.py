"""Layer-1 zero-model AIGC metadata detector for images and MP4/MOV videos.

Inspects PNG text chunks, JPEG/WebP EXIF/XMP/comment segments, C2PA JUMBF markers,
and MP4 head/tail metadata boxes for known generative-AI signatures.
"""

from __future__ import annotations

import logging
import os
import re

from api.mime import IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, extension

logger = logging.getLogger(__name__)

# Maximum bytes sampled from the start/end of a file to keep detection fast and bounded.
IMAGE_SAMPLE_BYTES = 512 * 1024
MP4_HEAD_BYTES = 512 * 1024
MP4_TAIL_BYTES = 1024 * 1024

_TOOL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ComfyUI", re.compile(r"\bcomfyui\b", re.IGNORECASE)),
    ("Midjourney", re.compile(r"\bmidjourney\b", re.IGNORECASE)),
    ("NovelAI", re.compile(r"\bnovelai\b", re.IGNORECASE)),
    ("Kling", re.compile(r"\bkling(?:\s*ai)?\b|可灵", re.IGNORECASE)),
    ("Jimeng", re.compile(r"\bjimeng\b|\bdreamina\b|即梦", re.IGNORECASE)),
    ("Sora", re.compile(r"\bopenai\s*sora\b|\bsora\b(?=.*(?:video|generat|c2pa|openai))", re.IGNORECASE)),
    ("Runway", re.compile(r"\brunway(?:ml|\s*gen[- ]?\d)?\b", re.IGNORECASE)),
    (
        "Stable Diffusion",
        re.compile(
            r"\bstable\s*diffusion\b|\bautomatic1111\b|\bforge\b.*steps:\s*\d+|negative prompt:.*steps:\s*\d+",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    ("C2PA", re.compile(r"c2pa|contentcredentials|jumbf.*c2pa|trainedAlgorithmicMedia", re.IGNORECASE)),
)


def _match_text_signatures(text: str) -> tuple[float, str] | tuple[None, str]:
    if not text:
        return None, ""
    for tool, pattern in _TOOL_PATTERNS:
        if pattern.search(text):
            return 1.0, f"metadata:{tool}"
    return None, ""


def _read_png_metadata(path: str) -> tuple[float, str] | tuple[None, str]:
    try:
        from PIL import Image

        with Image.open(path) as img:
            info = getattr(img, "info", {}) or {}
            # ComfyUI always writes workflow and/or prompt JSON chunks.
            if "workflow" in info or "prompt" in info:
                val = f"{info.get('workflow', '')} {info.get('prompt', '')}"
                score, source = _match_text_signatures(val)
                if score is not None:
                    return score, source
                return 1.0, "metadata:ComfyUI"
            if "parameters" in info:
                params = str(info.get("parameters") or "")
                score, source = _match_text_signatures(params)
                if score is not None:
                    return score, source
                if "Steps:" in params or "Negative prompt:" in params:
                    return 1.0, "metadata:Stable Diffusion"
            combined = " ".join(
                f"{k}: {v}"
                for k, v in info.items()
                if isinstance(k, str) and isinstance(v, (str, bytes))
            )
            return _match_text_signatures(combined)
    except Exception:
        logger.debug("aigc_metadata: PIL PNG inspect skipped for %s", path, exc_info=True)
        return None, ""


def _read_image_raw_metadata(path: str) -> tuple[float, str] | tuple[None, str]:
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            head = fh.read(IMAGE_SAMPLE_BYTES)
            tail = b""
            if size > IMAGE_SAMPLE_BYTES:
                fh.seek(max(0, size - IMAGE_SAMPLE_BYTES))
                tail = fh.read(IMAGE_SAMPLE_BYTES)
        raw = head + b"\n" + tail
        # Explicit C2PA JUMBF box check in raw bytes
        if b"jumb" in raw and b"c2pa" in raw:
            decoded = raw.decode("utf-8", errors="ignore")
            score, source = _match_text_signatures(decoded)
            return (score, source) if score is not None else (1.0, "metadata:C2PA")
        decoded = raw.decode("utf-8", errors="ignore")
        return _match_text_signatures(decoded)
    except OSError:
        return None, ""


def _read_mp4_metadata(path: str) -> tuple[float, str] | tuple[None, str]:
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            head = fh.read(MP4_HEAD_BYTES)
            tail = b""
            if size > MP4_HEAD_BYTES:
                fh.seek(max(0, size - MP4_TAIL_BYTES))
                tail = fh.read(MP4_TAIL_BYTES)
        raw = head + b"\n" + tail
        if b"c2pa" in raw and (b"jumb" in raw or b"uuid" in raw):
            decoded = raw.decode("utf-8", errors="ignore")
            score, source = _match_text_signatures(decoded)
            return (score, source) if score is not None else (1.0, "metadata:C2PA")
        decoded = raw.decode("utf-8", errors="ignore")
        # Require metadata box hints nearby for MP4 to avoid random binary false positives.
        lower = decoded.lower()
        if any(marker in lower for marker in ("moov", "udta", "meta", "xmp", "aigc", "c2pa", "comfyui", "kling", "jimeng", "runway")):
            return _match_text_signatures(decoded)
        return None, ""
    except OSError:
        return None, ""


def detect_aigc_metadata(path: str | None) -> tuple[float | None, str]:
    """Return ``(1.0, 'metadata:<tool>')`` if AIGC metadata is present, else ``(None, '')``."""
    if not path or not os.path.isfile(path):
        return None, ""
    ext = extension(path)
    if ext == ".png":
        score, source = _read_png_metadata(path)
        if score is not None:
            return score, source
        return _read_image_raw_metadata(path)
    if ext in VIDEO_EXTENSIONS:
        return _read_mp4_metadata(path)
    if ext in IMAGE_EXTENSIONS:
        return _read_image_raw_metadata(path)
    return None, ""
