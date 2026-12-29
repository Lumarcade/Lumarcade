"""Background backfill for deferred video animated previews."""

from __future__ import annotations

import logging

from django.db.models import Q, QuerySet
from django.utils import timezone

from api.jobs.queue import enqueue_task, open_dedupe_keys
from api.jobs.worker import checkpoint
from api.models import Photo, User
from api.runtime.features import feature_enabled
from api.thumbnails import render

logger = logging.getLogger(__name__)

VIDEO_PREVIEW_BACKFILL_KEY_PREFIX = "video-animated-previews"
VIDEO_PREVIEW_BACKFILL_PRIORITY = -10


def video_preview_backfill_key(user: User) -> str:
    return f"{VIDEO_PREVIEW_BACKFILL_KEY_PREFIX}:user:{user.pk}"


def videos_missing_animated_previews(user: User) -> QuerySet[Photo]:
    """Return normal-library videos for ``user`` that still need an mp4 preview."""
    if not feature_enabled("VIDEO_PREVIEWS"):
        return Photo.objects.none()
    return (
        Photo.objects.owned_by(user)
        .filter(
            video=True,
            removed=False,
            in_trashcan=False,
            out_of_library=False,
            hidden=False,
            main_file__isnull=False,
            main_file__missing=False,
            thumbnail__isnull=False,
        )
        .exclude(
            Q(thumbnail__thumbnail_big="")
            | Q(thumbnail__square_thumbnail__endswith=".mp4")
        )
        .order_by("pk")
    )


def backfill_video_animated_previews(user_or_id: User | int) -> dict[str, int]:
    """Generate missing animated mp4 previews for normal-library videos."""
    user = (
        user_or_id
        if isinstance(user_or_id, User)
        else User.objects.filter(pk=user_or_id, is_active=True).first()
    )
    if user is None or not feature_enabled("VIDEO_PREVIEWS"):
        return {"generated": 0, "skipped": 0, "failed": 0}

    generated = 0
    skipped = 0
    failed = 0
    videos = videos_missing_animated_previews(user).select_related(
        "main_file", "thumbnail"
    )
    for photo in videos:
        checkpoint()
        still_eligible = (
            Photo.objects.owned_by(user)
            .filter(
                pk=photo.pk,
                video=True,
                removed=False,
                in_trashcan=False,
                out_of_library=False,
                hidden=False,
            )
            .exists()
        )
        if not still_eligible:
            skipped += 1
            continue
        thumbnail = photo.thumbnail
        try:
            render.generate_thumbnail(thumbnail, defer_animated=False)
        except Exception as error:
            logger.warning(
                "could not backfill animated preview for video %s: %s",
                photo.image_hash,
                error,
            )
            failed += 1
            continue
        if thumbnail.has_animated_squares and render.does_video_thumbnail_exist(
            "square_thumbnails", photo.image_hash
        ):
            Photo.objects.filter(pk=photo.pk).update(last_modified=timezone.now())
            generated += 1
        else:
            skipped += 1

    return {"generated": generated, "skipped": skipped, "failed": failed}


def enqueue_video_animated_previews_backfill(user: User) -> bool:
    """Queue a low-priority deduplicated task to backfill video animated previews."""
    if (
        not feature_enabled("VIDEO_PREVIEWS")
        or not videos_missing_animated_previews(user).exists()
    ):
        return False
    key = video_preview_backfill_key(user)
    was_open = key in open_dedupe_keys(key)
    enqueue_task(
        backfill_video_animated_previews,
        user,
        dedupe_key=key,
        priority=VIDEO_PREVIEW_BACKFILL_PRIORITY,
    )
    return not was_open
