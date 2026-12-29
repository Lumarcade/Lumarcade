"""Fast ingest mode, incremental AI backfill, and optional late-night scheduling."""

from __future__ import annotations

import datetime
import logging
from typing import Any

from constance import config as site_config
from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from api.directory_watcher.processing_jobs import (
    active_ocr_model,
    add_geolocation,
    generate_ocr,
    generate_tags,
    needs_face_scan,
    photos_needing_ocr,
    photos_to_tag,
    probe_videos,
    scan_faces,
    videos_to_probe,
)
from api.geocode.photo_location import needs_geocoding
from api.jobs.queue import (
    JobStep,
    enqueue_unique_followups,
    hold_schedules,
    remove_schedule,
    replace_schedule,
)
from api.models import LongRunningJob, Photo, User
from api.models.photo import BurstState
from api.models.task_queue import TaskSchedule
from api.runtime.features import feature_enabled
from api.search.embedding_jobs import (
    batch_calculate_clip_embedding,
    photos_missing_clip_embeddings,
)
from api.search.semantic import semantic_shares_tagger
from api.stacks.new_bursts import has_new_photos, stack_new_bursts_job
from api.thumbnails.animated_previews import (
    enqueue_video_animated_previews_backfill,
    videos_missing_animated_previews,
)
from api.video import color

logger = logging.getLogger(__name__)

SCHEDULED_AI_ENRICH = "api.directory_watcher.ingest_mode.scheduled_ai_backfill"
INTENDED_AT = "intended_at"
DEFAULT_SCHEDULE_HOUR = 3


def _constance_bool(name: str, default: bool) -> bool:
    try:
        return bool(getattr(site_config, name))
    except Exception:
        return default


def _constance_int(name: str, default: int) -> int:
    try:
        return int(getattr(site_config, name))
    except Exception:
        return default


def _constance_str(name: str, default: str = "") -> str:
    try:
        val = getattr(site_config, name)
        return str(val) if val is not None else default
    except Exception:
        return default


def is_fast_ingest_only() -> bool:
    return _constance_bool("FAST_INGEST_ONLY", False)


def is_fast_ingest_probe_hdr() -> bool:
    return _constance_bool("FAST_INGEST_PROBE_HDR", True)


def ai_enrich_schedule_enabled() -> bool:
    return _constance_bool("AI_ENRICH_SCHEDULE_ENABLED", False)


def ai_enrich_schedule_hour() -> int:
    hour = _constance_int("AI_ENRICH_SCHEDULE_HOUR", DEFAULT_SCHEDULE_HOUR)
    return max(0, min(23, hour))


def last_auto_backfill_date() -> str:
    return _constance_str("AI_ENRICH_LAST_RUN_DATE", "")


def _pending_querysets(user: User) -> dict[str, QuerySet[Photo]]:
    owned = Photo.objects.owned_by(user)
    empty = owned.none()

    tags_qs = (
        photos_to_tag(user, full_scan=False)
        if semantic_shares_tagger()
        else empty
    )
    clip_qs = photos_missing_clip_embeddings(user)
    faces_qs = (
        owned.filter(needs_face_scan())
        if feature_enabled("FACE_DETECTION")
        else empty
    )
    ocr_model = active_ocr_model()
    ocr_qs = (
        photos_needing_ocr(user, ocr_model)
        if ocr_model is not None
        else empty
    )
    geo_qs = (
        owned.filter(needs_geocoding())
        if feature_enabled("REVERSE_GEOCODING")
        else empty
    )
    bursts_qs = (
        owned.filter(
            hidden=False,
            in_trashcan=False,
            removed=False,
            archived=False,
            out_of_library=False,
            burst_state=BurstState.NEW,
            metadata_read_at__isnull=False,
        )
        if has_new_photos(user)
        else empty
    )
    probe_qs = videos_to_probe(user) if color.can_probe() else empty

    return {
        "tags": tags_qs,
        "clip": clip_qs,
        "faces": faces_qs,
        "ocr": ocr_qs,
        "geolocation": geo_qs,
        "bursts": bursts_qs,
        "video_probe": probe_qs,
    }


def pending_ai_counts(user: User) -> dict[str, int]:
    """Return per-task pending counts and distinct total photos needing AI backfill."""
    querysets = _pending_querysets(user)
    counts = {name: qs.count() for name, qs in querysets.items()}

    union_q = Q()
    has_any = False
    for name, qs in querysets.items():
        if counts[name] > 0:
            union_q |= Q(pk__in=qs.values("pk"))
            has_any = True

    video_previews_qs = videos_missing_animated_previews(user)
    if video_previews_qs.exists():
        union_q |= Q(pk__in=video_previews_qs.values("pk"))
        has_any = True

    total = Photo.objects.owned_by(user).filter(union_q).distinct().count() if has_any else 0
    return {**counts, "total": total}


_JOB_LABELS: dict[int, str] = {
    LongRunningJob.JOB_PROBE_VIDEOS: "video_probe",
    LongRunningJob.JOB_GENERATE_TAGS: "tags",
    LongRunningJob.JOB_CALCULATE_CLIP_EMBEDDINGS: "clip",
    LongRunningJob.JOB_SCAN_FACES: "faces",
    LongRunningJob.JOB_GENERATE_OCR: "ocr",
    LongRunningJob.JOB_ADD_GEOLOCATION: "geolocation",
    LongRunningJob.JOB_DETECT_STACKS: "bursts",
}


def enqueue_ai_backfill(user: User, *, include_video_probe: bool = True) -> dict[str, Any]:
    """Queue incremental AI backfill jobs for ``user`` using dedupe keys."""
    querysets = _pending_querysets(user)
    steps: list[JobStep] = []

    if include_video_probe and querysets["video_probe"].exists():
        steps.append(JobStep(LongRunningJob.JOB_PROBE_VIDEOS, probe_videos, (user,)))

    has_tags = bool(semantic_shares_tagger() and querysets["tags"].exists())
    if has_tags:
        steps.append(JobStep(LongRunningJob.JOB_GENERATE_TAGS, generate_tags, (user,)))

    if querysets["clip"].exists():
        steps.append(
            JobStep(
                LongRunningJob.JOB_CALCULATE_CLIP_EMBEDDINGS,
                batch_calculate_clip_embedding,
                (user,),
                {"wait_for_tags": has_tags},
            )
        )

    if feature_enabled("FACE_DETECTION") and querysets["faces"].exists():
        steps.append(
            JobStep(
                LongRunningJob.JOB_SCAN_FACES,
                scan_faces,
                (user,),
                {"full_scan": False},
            )
        )

    if active_ocr_model() is not None and querysets["ocr"].exists():
        steps.append(JobStep(LongRunningJob.JOB_GENERATE_OCR, generate_ocr, (user,)))

    if feature_enabled("REVERSE_GEOCODING") and querysets["geolocation"].exists():
        steps.append(
            JobStep(
                LongRunningJob.JOB_ADD_GEOLOCATION,
                add_geolocation,
                (user,),
                {"full_scan": False},
            )
        )

    if querysets["bursts"].exists():
        steps.append(
            JobStep(LongRunningJob.JOB_DETECT_STACKS, stack_new_bursts_job, (user,))
        )

    has_video_previews = videos_missing_animated_previews(user).exists()

    if not steps and not has_video_previews:
        return {"queued": [], "skipped": [], "job_ids": [], "total_queued": 0}

    jobs = enqueue_unique_followups(user, steps) if steps else []
    queued_types = {job.job_type for job in jobs}
    queued = [_JOB_LABELS[step.job_type] for step in steps if step.job_type in queued_types]
    skipped = [_JOB_LABELS[step.job_type] for step in steps if step.job_type not in queued_types]
    if has_video_previews:
        if enqueue_video_animated_previews_backfill(user):
            queued.append("video_previews")
        else:
            skipped.append("video_previews")
    return {
        "queued": queued,
        "skipped": skipped,
        "job_ids": [str(job.job_id) for job in jobs],
        "total_queued": len(queued),
    }


def _next_schedule_run(now: datetime.datetime, hour: int) -> datetime.datetime:
    local = timezone.localtime(now)
    target_time = datetime.time(hour, 0)
    today_candidate = timezone.make_aware(
        datetime.datetime.combine(local.date(), target_time), local.tzinfo
    )
    if today_candidate > now:
        return today_candidate
    tomorrow = local.date() + datetime.timedelta(days=1)
    return timezone.make_aware(
        datetime.datetime.combine(tomorrow, target_time), local.tzinfo
    )


def sync_ai_enrich_schedule() -> bool:
    """Create, update, or remove the daily late-night AI backfill TaskSchedule."""
    with transaction.atomic():
        hold_schedules()
        if not ai_enrich_schedule_enabled():
            return remove_schedule(SCHEDULED_AI_ENRICH)
        hour = ai_enrich_schedule_hour()
        next_run = _next_schedule_run(timezone.now(), hour)
        return replace_schedule(
            SCHEDULED_AI_ENRICH,
            schedule_type=TaskSchedule.DAILY,
            name=f"AI backfill: daily at {hour:02d}:00",
            next_run=next_run,
            intended_date_kwarg=INTENDED_AT,
        )


def scheduled_ai_backfill(intended_at: datetime.datetime | None = None) -> dict[str, Any]:
    """Run scheduled AI backfill at most once per local day when enabled."""
    if not ai_enrich_schedule_enabled():
        return {"ran": False, "reason": "disabled"}

    reference = intended_at or timezone.now()
    today = timezone.localtime(reference).date().isoformat()
    if last_auto_backfill_date() == today:
        return {"ran": False, "reason": "already_ran_today"}

    users = list(
        User.objects.filter(~Q(scan_directory=""), is_active=True).order_by("id")
    )
    queued_users: list[int] = []
    for user in users:
        result = enqueue_ai_backfill(user)
        if result["total_queued"] > 0:
            queued_users.append(int(user.pk))

    site_config.AI_ENRICH_LAST_RUN_DATE = today
    return {"ran": True, "date": today, "queued_users": queued_users}
