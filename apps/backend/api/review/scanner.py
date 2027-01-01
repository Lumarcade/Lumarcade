"""AIGC & NSFW scanning orchestrator for single photos, videos, and idle batches."""

from __future__ import annotations

import logging
from typing import Any

from django.db.models import Q, QuerySet
from django.utils import timezone

from api.models.media_review import AigcStatus, MediaReviewSignal, NsfwStatus
from api.models.photo import Photo
from api.models.user import User
from api.review import visual_detectors
from api.review.aigc_metadata import detect_aigc_metadata
from api.review.visual_detectors import AIGC_COMPONENT_ID, NSFW_COMPONENT_ID
from api.video.frame_pipeline import extracted_video_frames, parse_video_duration

logger = logging.getLogger(__name__)

REVIEW_MIN_SCORE = 0.30
NSFW_AUTO_VAULT_THRESHOLD = 0.90


def _photo_source_path(photo: Photo) -> str | None:
    main = getattr(photo, "main_file", None)
    if main is not None and main.path:
        return main.path
    return None


def _photo_thumb_path(photo: Photo) -> str | None:
    try:
        thumb = photo.thumbnail
        if thumb and thumb.thumbnail_big:
            return thumb.thumbnail_big.path
    except Exception:
        return None
    return None


def pending_review_photos(user: User) -> QuerySet[Photo]:
    """In-library photos/videos owned by ``user`` that have not been review-scanned yet."""
    return (
        Photo.objects.owned_by(user)
        .filter(out_of_library=False, in_trashcan=False, removed=False)
        .filter(Q(review_signal__isnull=True) | Q(review_signal__scanned_at__isnull=True))
        .exclude(
            Q(review_signal__aigc_status__in=(AigcStatus.IGNORED, AigcStatus.CONFIRMED))
            & Q(review_signal__nsfw_status__in=(NsfwStatus.IGNORED, NsfwStatus.MOVED_TO_VAULT))
        )
        .select_related("main_file", "thumbnail", "review_signal")
        .order_by("-added_on")
    )


def pending_review_photos_all() -> QuerySet[Photo]:
    """In-library unreviewed photos/videos across all active users."""
    return (
        Photo.objects.filter(
            owner__is_active=True,
            out_of_library=False,
            in_trashcan=False,
            removed=False,
        )
        .filter(Q(review_signal__isnull=True) | Q(review_signal__scanned_at__isnull=True))
        .exclude(
            Q(review_signal__aigc_status__in=(AigcStatus.IGNORED, AigcStatus.CONFIRMED))
            & Q(review_signal__nsfw_status__in=(NsfwStatus.IGNORED, NsfwStatus.MOVED_TO_VAULT))
        )
        .select_related("main_file", "thumbnail", "review_signal")
        .order_by("-added_on")
    )


def scan_photo_review(photo: Photo, user: User) -> MediaReviewSignal | None:
    """Run AIGC (metadata + optional visual) and optional NSFW detection on one item."""
    if photo.out_of_library or photo.in_trashcan or photo.removed:
        return None

    signal, _ = MediaReviewSignal.objects.get_or_create(photo=photo)
    skip_aigc = signal.aigc_status in (AigcStatus.IGNORED, AigcStatus.CONFIRMED)
    skip_nsfw = signal.nsfw_status in (NsfwStatus.IGNORED, NsfwStatus.MOVED_TO_VAULT)
    if skip_aigc and skip_nsfw:
        return signal

    src_path = _photo_source_path(photo)
    thumb_path = _photo_thumb_path(photo)
    aigc_installed = visual_detectors.is_model_installed(AIGC_COMPONENT_ID)
    nsfw_installed = visual_detectors.is_model_installed(NSFW_COMPONENT_ID)

    # Layer 1: zero-model metadata check for AIGC.
    if not skip_aigc and src_path:
        meta_score, meta_source = detect_aigc_metadata(src_path)
        if meta_score is not None:
            signal.aigc_score = meta_score
            signal.aigc_source = meta_source
            signal.aigc_peak_frame_score = meta_score

    # Layer 2: optional ONNX visual detectors.
    need_visual_aigc = not skip_aigc and signal.aigc_score != 1.0 and aigc_installed
    need_visual_nsfw = not skip_nsfw and nsfw_installed

    if need_visual_aigc or need_visual_nsfw:
        if photo.video and src_path:
            duration = parse_video_duration(photo.video_length)
            with extracted_video_frames(src_path, duration, photo.video_color_transfer) as frame_paths:
                candidates = frame_paths or ([thumb_path] if thumb_path else [])
                if need_visual_aigc and candidates:
                    scores = [s for p in candidates if (s := visual_detectors.score_aigc_image(p)) is not None]
                    if scores:
                        avg = round(sum(scores) / len(scores), 4)
                        peak = round(max(scores), 4)
                        signal.aigc_score = round(0.6 * peak + 0.4 * avg, 4)
                        signal.aigc_peak_frame_score = peak
                        signal.aigc_source = "visual"
                if need_visual_nsfw and candidates:
                    scores = [s for p in candidates if (s := visual_detectors.score_nsfw_image(p)) is not None]
                    if scores:
                        signal.nsfw_score = round(max(scores), 4)
        else:
            img = thumb_path or src_path
            if img:
                if need_visual_aigc:
                    score = visual_detectors.score_aigc_image(img)
                    if score is not None:
                        signal.aigc_score = score
                        signal.aigc_peak_frame_score = score
                        signal.aigc_source = "visual"
                if need_visual_nsfw:
                    score = visual_detectors.score_nsfw_image(img)
                    if score is not None:
                        signal.nsfw_score = score

    signal.scanned_at = timezone.now()

    # Optional auto-move to 8001 vault when score >= 0.90 and explicitly enabled.
    auto_vault = bool(getattr(user, "nsfw_auto_vault_enabled", False))
    if (
        not skip_nsfw
        and auto_vault
        and signal.nsfw_score is not None
        and signal.nsfw_score >= NSFW_AUTO_VAULT_THRESHOLD
    ):
        from api.vault.importing import import_photos

        result = import_photos(user, None, [photo])
        if int(result.get("imported", 0)) > 0:
            signal.nsfw_status = NsfwStatus.MOVED_TO_VAULT

    signal.save()
    return signal


def _review_stage(photo: Photo) -> str:
    if photo.video:
        return "video_frames"
    if visual_detectors.is_model_installed(NSFW_COMPONENT_ID) and not visual_detectors.is_model_installed(
        AIGC_COMPONENT_ID
    ):
        return "nsfw"
    return "aigc"


def run_idle_review_batch(user: User, limit: int = 30) -> dict[str, Any]:
    """Scan a low-priority batch of unreviewed in-library items for ``user``."""
    from api.jobs import idle_scheduler

    pending_qs = pending_review_photos(user)
    total_pending = pending_qs.count()
    photos = list(pending_qs[: max(1, limit)])
    if not photos:
        idle_scheduler.clear_idle_recognition_state()
        return {"scanned": 0, "auto_vaulted": 0}

    scanned = 0
    auto_vaulted = 0
    first_stage = _review_stage(photos[0])
    idle_scheduler.write_idle_recognition_state(
        active=True,
        stage=first_stage,
        user_id=user.id,
        processed=0,
        total=total_pending,
        remaining=total_pending,
    )
    try:
        for idx, photo in enumerate(photos, start=1):
            stage = _review_stage(photo)
            sig = scan_photo_review(photo, user)
            if sig is not None:
                scanned += 1
                if sig.nsfw_status == NsfwStatus.MOVED_TO_VAULT:
                    auto_vaulted += 1
            idle_scheduler.write_idle_recognition_state(
                active=True,
                stage=stage,
                user_id=user.id,
                processed=idx,
                total=total_pending,
                remaining=max(0, total_pending - idx),
            )
    finally:
        visual_detectors.unload_idle_sessions()
        idle_scheduler.clear_idle_recognition_state()
    return {"scanned": scanned, "auto_vaulted": auto_vaulted}
