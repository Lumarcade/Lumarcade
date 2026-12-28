"""Stills for the private space's grid: one per item, made when it is uploaded.

Opening an album fetches these, not the items: a grid of videos used to pull
every whole file into the browser before it showed anything. A photo is
scaled down by the library's own decoder (so a phone's HEIC or a camera's RAW
works), a video's frame is grabbed by ``api.video.frames``; a file neither can
read keeps no thumbnail and the grid shows a placeholder instead.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

import pyvips
from django.core.exceptions import SuspiciousFileOperation

from api.thumbnails import decoding
from api.vault import storage
from api.vault.models import VaultItem
from api.video import frames

logger = logging.getLogger(__name__)

#: The longest side of a thumbnail. A tile is a couple of hundred pixels on a
#: phone and its double-density screen takes twice that.
THUMB_SIZE = 512
#: The second of a video the still comes from: past a fade-in, before a film
#: has usually changed scene.
VIDEO_FRAME_SECOND = 1.0
#: Dedupe key prefix for background vault thumbnail tasks, scoped per owner.
THUMB_TASK_PREFIX = "vault-thumb:"


def thumb_dedupe_key(owner_id: int, item_id: int) -> str:
    return f"{THUMB_TASK_PREFIX}{owner_id}:{item_id}"


def _reuse_photo_thumbnail(photo_id: object, target: Path) -> bool:
    """Scale an existing library ``thumbnail_big`` instead of re-decoding the original."""
    if photo_id is None:
        return False
    from api.models.thumbnail import Thumbnail

    thumb = Thumbnail.objects.filter(photo_id=photo_id).first()
    if thumb is None or not thumb.thumbnail_big:
        return False
    try:
        big_path = thumb.thumbnail_big.path
    except ValueError, SuspiciousFileOperation:
        return False
    if not big_path or not os.path.exists(big_path):
        return False
    try:
        picture = decoding.thumbnail(big_path, THUMB_SIZE)
        picture.jpegsave(str(target), Q=82)
    except OSError, ValueError, pyvips.Error:
        target.unlink(missing_ok=True)
        return False
    return target.exists()


def make(
    item: VaultItem, source_path: str, *, photo_id: object = None
) -> bool:
    """Write the item's thumbnail beside it; False when the file cannot be read.

    Prefers scaling the referenced library photo's existing ``thumbnail_big``
    when available so moves from the library avoid re-decoding originals or
    re-running ``ffprobe``/``ffmpeg``.
    """
    target = storage.thumb_path(item.owner_id, item.stored_name)
    target.parent.mkdir(parents=True, exist_ok=True)
    effective_photo_id = photo_id if photo_id is not None else item.photo_id
    if _reuse_photo_thumbnail(effective_photo_id, target):
        return True
    try:
        if item.media_type == VaultItem.VIDEO:
            frames.grab_frame(
                source_path, VIDEO_FRAME_SECOND, str(target), max_width=THUMB_SIZE
            )
        else:
            picture = decoding.thumbnail(source_path, THUMB_SIZE)
            picture.jpegsave(str(target), Q=82)
    except OSError, ValueError, pyvips.Error, frames.FrameError:
        logger.warning("vault: no thumbnail for item %s", item.pk)
        target.unlink(missing_ok=True)
        return False
    return target.exists()


def make_for_item_task(
    item_id: int, source_path: str, photo_id: str | None = None
) -> bool:
    """Background worker entrypoint that generates a single vault item's thumbnail."""
    item = VaultItem.objects.filter(pk=item_id).first()
    if item is None:
        return False
    return make(item, source_path, photo_id=photo_id)


def enqueue_for_item(
    item: VaultItem, source_path: str, *, photo_id: object = None
) -> None:
    """Enqueue thumbnail generation on the shared background task queue."""
    from api.jobs.queue import enqueue_task

    effective_photo_id = photo_id if photo_id is not None else item.photo_id
    serialized_photo_id = str(effective_photo_id) if effective_photo_id is not None else None
    enqueue_task(
        make_for_item_task,
        item.pk,
        source_path,
        photo_id=serialized_photo_id,
        dedupe_key=thumb_dedupe_key(item.owner_id, item.pk),
    )


def pending_count(owner_id: int) -> int:
    """Count open (waiting/queued/running) thumbnail tasks for ``owner_id``."""
    from api.models.task_queue import QueuedTask

    return (
        QueuedTask.objects.open()
        .filter(dedupe_key__startswith=f"{THUMB_TASK_PREFIX}{owner_id}:")
        .count()
    )
