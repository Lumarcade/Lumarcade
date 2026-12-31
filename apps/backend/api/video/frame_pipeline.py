"""Single-pass video keyframe extraction for multi-way AI reuse.

Extracts 3 to 5 representative keyframes across a video using ``api.video.frames.grab_frame``
inside a temporary directory that is automatically deleted on exit. Downstream stages
(OpenCLIP tagging + L2-pooled embeddings, OCR, captioning, AIGC/NSFW visual scoring)
all read the same extracted files instead of spawning ffmpeg multiple times.
"""

from __future__ import annotations

import logging
import os
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager

from api.mime import JPEG_EXTENSION
from api.video import frames

logger = logging.getLogger(__name__)


def parse_video_duration(raw: object) -> float:
    """Parse ``Photo.video_length`` (seconds string, float, int, or HH:MM:SS) to float seconds."""
    if raw is None:
        return 0.0
    if isinstance(raw, (int, float)):
        return max(0.0, float(raw))
    text = str(raw).strip()
    if not text:
        return 0.0
    try:
        return max(0.0, float(text))
    except ValueError:
        pass
    parts = text.split(":")
    if 2 <= len(parts) <= 3:
        try:
            values = [float(p) for p in parts]
            if len(values) == 2:
                return max(0.0, values[0] * 60.0 + values[1])
            return max(0.0, values[0] * 3600.0 + values[1] * 60.0 + values[2])
        except ValueError:
            return 0.0
    return 0.0


def sample_timestamps(duration: float, *, max_frames: int = 5) -> list[float]:
    """Choose 3–5 evenly spaced timestamps avoiding leading/trailing black frames."""
    if duration <= 0:
        return []
    if duration <= 15.0 or max_frames <= 3:
        fractions = (0.15, 0.5, 0.85)
    elif duration <= 60.0 or max_frames == 4:
        fractions = (0.12, 0.37, 0.63, 0.88)
    else:
        fractions = (0.10, 0.30, 0.50, 0.70, 0.90)
    return [round(duration * f, 3) for f in fractions[: max(3, min(5, max_frames))]]


@contextmanager
def extracted_video_frames(
    path: str,
    duration: float,
    transfer: str | None = None,
    *,
    max_frames: int = 5,
    max_width: int | None = frames.DEFAULT_FRAME_MAX_WIDTH,
) -> Iterator[list[str]]:
    """Extract keyframes once into a temp directory and delete them automatically on exit."""
    if not path or duration <= 0 or not os.path.exists(path):
        yield []
        return

    timestamps = sample_timestamps(duration, max_frames=max_frames)
    with tempfile.TemporaryDirectory(prefix="lp-vframes-") as folder:
        paths: list[str] = []
        for idx, ts in enumerate(timestamps):
            target = os.path.join(folder, f"frame-{idx}{JPEG_EXTENSION}")
            try:
                frames.grab_frame(path, ts, target, transfer, max_width=max_width)
            except frames.FrameError:
                logger.debug("frame_pipeline: skipped frame %s at %.2fs for %s", idx, ts, path)
                continue
            if os.path.exists(target):
                paths.append(target)
        yield paths
