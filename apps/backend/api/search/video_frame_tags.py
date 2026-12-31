"""Labelling a video from several frames instead of its cover (1.6.0.82).

The tagger reads one image, and a video's cover frame is often not what the clip is about: a
label seen once may be an accident, one seen in most frames is the subject. Three frames and a
vote is the cheap fix; a clip ffmpeg cannot read keeps its single-frame tags.
"""

from __future__ import annotations

import logging
import os
import tempfile
from collections import Counter
from collections.abc import Iterable

from api.mime import JPEG_EXTENSION
from api.search.semantic import create_clip_embeddings
from api.video import frames
from api.video.frame_pipeline import extracted_video_frames

#: Where along the clip the stills come from, as fractions of its length.
SAMPLE_POINTS = (0.1, 0.5, 0.9)

logger = logging.getLogger(__name__)

#: A label must appear in this many frames to be kept.
MIN_VOTES = 2


def _mean_l2_pool(embeddings: list[list[float]]) -> tuple[list[float] | None, float | None]:
    """Compute element-wise mean of embeddings and L2-normalize the result."""
    if not embeddings:
        return None, None
    import math

    dim = len(embeddings[0])
    if dim == 0:
        return None, None
    valid = [e for e in embeddings if len(e) == dim]
    if not valid:
        return None, None
    n = float(len(valid))
    mean = [sum(e[i] for e in valid) / n for i in range(dim)]
    norm = math.sqrt(sum(v * v for v in mean))
    if norm <= 0.0:
        return None, None
    normalized = [round(v / norm, 7) for v in mean]
    return normalized, 1.0


def tags_and_embedding_from_paths(
    frame_paths: list[str],
) -> tuple[list[str] | None, list[float] | None, float | None]:
    """Compute voted tags and L2-normalized mean-pooled CLIP embedding from pre-extracted frames."""
    per_frame: list[list[str]] = []
    frame_embs: list[list[float]] = []
    for target in frame_paths:
        try:
            embeddings, _magnitudes, tags = create_clip_embeddings(
                [target], with_tags=True
            )
        except Exception:  # noqa: BLE001 - a failed sidecar call must not end the job
            logger.warning("No tags/embedding from frame %s", target, exc_info=True)
            continue
        if tags and tags[0]:
            per_frame.append(tags[0])
        if embeddings and embeddings[0] is not None:
            raw = embeddings[0]
            frame_embs.append(raw.tolist() if hasattr(raw, "tolist") else list(raw))
    voted = vote(per_frame) if len(per_frame) >= MIN_VOTES else None
    mean_emb, mag = _mean_l2_pool(frame_embs)
    return voted, mean_emb, mag


def tags_and_embedding_from_frames(
    path: str, duration: float, transfer: str | None = None
) -> tuple[list[str] | None, list[float] | None, float | None]:
    """Extract keyframes once and return ``(voted_tags, mean_l2_embedding, magnitude)``."""
    with extracted_video_frames(path, duration, transfer) as frame_paths:
        if not frame_paths:
            return None, None, None
        return tags_and_embedding_from_paths(frame_paths)


def vote(tag_lists: Iterable[Iterable[str]]) -> list[str]:
    """The labels seen in at least ``MIN_VOTES`` frames, most seen first (1.6.0.82)."""
    counts: Counter[str] = Counter()
    for tags in tag_lists:
        counts.update({tag.strip().lower() for tag in tags if tag.strip()})
    kept = [(label, count) for label, count in counts.items() if count >= MIN_VOTES]
    return [label for label, _ in sorted(kept, key=lambda pair: (-pair[1], pair[0]))]


def tags_from_frames(
    path: str, duration: float, transfer: str | None = None
) -> list[str] | None:
    """The tags a vote over the clip's frames agrees on; None when no frame was readable.

    Each still is tagged on its own so one bad frame cannot spoil the others; a clip whose
    frames are all unreadable returns None, which leaves the cover-frame tags in place.
    """
    if not os.path.exists(path) or duration <= 0:
        return None
    per_frame: list[list[str]] = []
    with tempfile.TemporaryDirectory(prefix="lp-tag-frames-") as folder:
        for index, point in enumerate(SAMPLE_POINTS):
            target = os.path.join(folder, f"frame-{index}{JPEG_EXTENSION}")
            try:
                frames.grab_frame(path, duration * point, target, transfer)
            except frames.FrameError:
                continue
            try:
                _embeddings, _magnitudes, tags = create_clip_embeddings(
                    [target], with_tags=True
                )
            except Exception:  # noqa: BLE001 - a failed sidecar call must not end the job
                logger.warning(
                    "No tags from frame %s of %s", index, path, exc_info=True
                )
                continue
            if tags and tags[0]:
                per_frame.append(tags[0])
    if len(per_frame) < MIN_VOTES:
        return None
    return vote(per_frame)
