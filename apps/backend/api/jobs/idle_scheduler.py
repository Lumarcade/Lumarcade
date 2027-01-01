"""Smart idle-aware auto-scheduler: learns active hours, runs maintenance when idle, and yields on return."""

from __future__ import annotations

import datetime
import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Any

from django.conf import settings

logger = logging.getLogger(__name__)

STATE_FILENAME = "idle_schedule_state.json"
IDLE_RECOGNITION_STATE_FILENAME = "idle_recognition_state.json"
IDLE_RECOGNITION_STALE_SEC = 120.0
IDLE_RECOGNITION_STAGES = ("aigc", "nsfw", "video_frames")
DEFAULT_QUIET_HOURS = [2, 3, 4, 5, 6]
ACTIVITY_WRITE_INTERVAL_SEC = 60.0
ACTIVE_YIELD_WINDOW_SEC = 300.0
AUTO_RUN_COOLDOWN_SEC = 6 * 3600.0
DAILY_DECAY = 0.90

_lock = threading.Lock()
_run_now_lock = threading.Lock()
_last_record_mono = 0.0

IGNORED_PREFIXES = (
    "/api/jobs",
    "/api/rqavailable",
    "/api/serverstats",
    "/api/admin/idle-schedule",
    "/api/windows/idle-recognition/status",
    "/api/ai-restore/jobs/",
    "/api/parallel-workers",
    "/api/processing-status",
    "/static/",
    "/assets/",
    "/favicon",
    "/manifest.json",
)


def _state_path() -> Path:
    return Path(settings.BASE_DATA) / STATE_FILENAME


def _recognition_state_path() -> Path:
    return Path(settings.BASE_DATA) / IDLE_RECOGNITION_STATE_FILENAME


def _inactive_recognition_state() -> dict[str, Any]:
    return {
        "active": False,
        "stage": None,
        "user_id": None,
        "processed": 0,
        "total": 0,
        "remaining": 0,
        "updated_ts": 0.0,
        "updated_at": None,
    }


def _public_recognition_payload(
    state: dict[str, Any] | None = None,
    *,
    pending_count: int = 0,
    last_auto_run_at: str | None = None,
    last_auto_run_summary: str = "",
) -> dict[str, Any]:
    if not state or not state.get("active"):
        return {
            "active": False,
            "stage": None,
            "processed": 0,
            "total": 0,
            "remaining": 0,
            "updated_at": None,
            "pending_count": max(0, int(pending_count)),
            "last_auto_run_at": last_auto_run_at,
            "last_auto_run_summary": last_auto_run_summary,
        }
    return {
        "active": True,
        "stage": state.get("stage"),
        "processed": int(state.get("processed") or 0),
        "total": int(state.get("total") or 0),
        "remaining": int(state.get("remaining") or 0),
        "updated_at": state.get("updated_at"),
        "pending_count": max(0, int(pending_count)),
        "last_auto_run_at": last_auto_run_at,
        "last_auto_run_summary": last_auto_run_summary,
    }


def write_idle_recognition_state(
    *,
    active: bool,
    stage: str | None = None,
    user_id: int | None = None,
    processed: int = 0,
    total: int = 0,
    remaining: int | None = None,
    now_ts: float | None = None,
) -> dict[str, Any]:
    """Atomically write cross-process idle recognition progress to DATA_DIR."""
    now = float(now_ts if now_ts is not None else time.time())
    if active:
        safe_total = max(0, int(total))
        safe_processed = max(0, int(processed))
        safe_remaining = (
            max(0, int(remaining))
            if remaining is not None
            else max(0, safe_total - safe_processed)
        )
        safe_stage = stage if stage in IDLE_RECOGNITION_STAGES else "aigc"
        payload: dict[str, Any] = {
            "active": True,
            "stage": safe_stage,
            "user_id": int(user_id) if user_id is not None else None,
            "processed": safe_processed,
            "total": safe_total,
            "remaining": safe_remaining,
            "updated_ts": now,
            "updated_at": datetime.datetime.fromtimestamp(now, tz=datetime.UTC).isoformat(),
        }
    else:
        payload = _inactive_recognition_state()
        payload["updated_ts"] = now

    path = _recognition_state_path()
    tmp = path.parent / f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    with _lock:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, path)
        except OSError:
            logger.debug("idle_scheduler: could not persist recognition state", exc_info=True)
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass
    return payload


def clear_idle_recognition_state(now_ts: float | None = None) -> dict[str, Any]:
    """Mark cross-process idle recognition state as inactive."""
    return write_idle_recognition_state(active=False, now_ts=now_ts)


def read_idle_recognition_state(
    now_ts: float | None = None,
    *,
    stale_sec: float = IDLE_RECOGNITION_STALE_SEC,
) -> dict[str, Any]:
    """Read cross-process idle recognition state, auto-expiring stale heartbeats."""
    path = _recognition_state_path()
    try:
        if not path.exists():
            return _inactive_recognition_state()
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or not raw.get("active"):
            return _inactive_recognition_state()
        updated_ts = float(raw.get("updated_ts") or 0.0)
        now = float(now_ts if now_ts is not None else time.time())
        if updated_ts <= 0.0 or (now - updated_ts) > stale_sec:
            return _inactive_recognition_state()
        stage = raw.get("stage")
        safe_stage = stage if stage in IDLE_RECOGNITION_STAGES else "aigc"
        raw_user_id = raw.get("user_id")
        safe_user_id = int(raw_user_id) if raw_user_id is not None else None
        total = max(0, int(raw.get("total") or 0))
        processed = max(0, int(raw.get("processed") or 0))
        remaining = max(0, int(raw.get("remaining") if raw.get("remaining") is not None else max(0, total - processed)))
        updated_at = raw.get("updated_at")
        if not isinstance(updated_at, str) or not updated_at:
            updated_at = datetime.datetime.fromtimestamp(updated_ts, tz=datetime.UTC).isoformat()
        return {
            "active": True,
            "stage": safe_stage,
            "user_id": safe_user_id,
            "processed": processed,
            "total": total,
            "remaining": remaining,
            "updated_ts": updated_ts,
            "updated_at": updated_at,
        }
    except Exception:
        logger.debug("idle_scheduler: could not read recognition state", exc_info=True)
        return _inactive_recognition_state()


def count_pending_idle_recognition(user: Any) -> int:
    """Count in-library items pending idle recognition visible to ``user``."""
    if user is None or not getattr(user, "is_authenticated", False):
        return 0
    from api.review import scanner

    is_admin = bool(getattr(user, "is_staff", False) or getattr(user, "is_superuser", False))
    try:
        if is_admin:
            return int(scanner.pending_review_photos_all().count())
        return int(scanner.pending_review_photos(user).count())
    except Exception:
        logger.debug("idle_scheduler: could not count pending review items", exc_info=True)
        return 0


def _last_auto_run_meta() -> tuple[str | None, str]:
    sched = load_state()
    ts = float(sched.get("last_auto_run_ts") or 0.0)
    last_at = (
        datetime.datetime.fromtimestamp(ts, tz=datetime.UTC).isoformat()
        if ts > 0
        else None
    )
    summary = str(sched.get("last_auto_run_summary") or "")
    return last_at, summary


def get_idle_recognition_status_for_user(
    user: Any,
    now_ts: float | None = None,
) -> dict[str, Any]:
    """Return non-sensitive idle recognition progress visible to ``user``."""
    pending_count = count_pending_idle_recognition(user)
    last_auto_run_at, last_auto_run_summary = _last_auto_run_meta()
    state = read_idle_recognition_state(now_ts=now_ts)
    if not state.get("active"):
        return _public_recognition_payload(
            pending_count=pending_count,
            last_auto_run_at=last_auto_run_at,
            last_auto_run_summary=last_auto_run_summary,
        )
    is_admin = bool(getattr(user, "is_staff", False) or getattr(user, "is_superuser", False))
    owner_id = state.get("user_id")
    user_id = getattr(user, "id", None)
    if not is_admin and (owner_id is None or user_id != owner_id):
        return _public_recognition_payload(
            pending_count=pending_count,
            last_auto_run_at=last_auto_run_at,
            last_auto_run_summary=last_auto_run_summary,
        )
    return _public_recognition_payload(
        state,
        pending_count=pending_count,
        last_auto_run_at=last_auto_run_at,
        last_auto_run_summary=last_auto_run_summary,
    )


def trigger_idle_recognition_now(
    user: Any,
    *,
    limit: int = 30,
    now_ts: float | None = None,
) -> dict[str, Any]:
    """Enqueue an immediate incremental idle recognition round if not already active."""
    from api.jobs.queue import enqueue_task
    from api.models.user import User
    from api.review.scanner import pending_review_photos, run_idle_review_batch

    now = float(now_ts if now_ts is not None else time.time())
    with _run_now_lock:
        if read_idle_recognition_state(now_ts=now).get("active"):
            return {
                "started": False,
                "already_running": True,
                "enqueued_users": 0,
                "status": get_idle_recognition_status_for_user(user, now_ts=now),
            }

        is_admin = bool(getattr(user, "is_staff", False) or getattr(user, "is_superuser", False))
        candidates = list(User.objects.filter(is_active=True)) if is_admin else [user]
        target_users: list[tuple[Any, int]] = []
        total_pending = 0
        for candidate in candidates:
            pending = int(pending_review_photos(candidate).count())
            if pending > 0:
                target_users.append((candidate, pending))
                total_pending += pending

        if not target_users:
            return {
                "started": False,
                "already_running": False,
                "enqueued_users": 0,
                "status": get_idle_recognition_status_for_user(user, now_ts=now),
            }

        safe_limit = max(1, min(100, int(limit)))
        for target_user, _count in target_users:
            enqueue_task(run_idle_review_batch, target_user, safe_limit)

        write_idle_recognition_state(
            active=True,
            stage="aigc",
            user_id=target_users[0][0].id,
            processed=0,
            total=total_pending,
            remaining=total_pending,
            now_ts=now,
        )
        with _lock:
            fresh = load_state()
            fresh["last_auto_run_ts"] = now
            fresh["last_auto_run_summary"] = "aigc_nsfw_scan"
            save_state(fresh)

        return {
            "started": True,
            "already_running": False,
            "enqueued_users": len(target_users),
            "status": get_idle_recognition_status_for_user(user, now_ts=now),
        }


def _default_state() -> dict[str, Any]:
    return {
        "enabled": True,
        "idle_minutes": 30,
        "yield_on_active": True,
        "tasks": {
            "scan_photos": True,
            "scan_faces": True,
            "cluster_faces": True,
            "ai_enrichment": True,
            "aigc_nsfw_scan": True,
        },
        "hourly_hits": [0.0] * 24,
        "last_decay_date": datetime.date.today().isoformat(),
        "last_active_ts": 0.0,
        "last_auto_run_ts": 0.0,
        "last_auto_run_summary": "",
    }


def load_state() -> dict[str, Any]:
    base = _default_state()
    path = _state_path()
    try:
        if path.exists():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                base.update(
                    {
                        k: v
                        for k, v in raw.items()
                        if k in base and k != "tasks" and k != "hourly_hits"
                    }
                )
                if isinstance(raw.get("tasks"), dict):
                    base["tasks"].update(
                        {
                            k: bool(v)
                            for k, v in raw["tasks"].items()
                            if k in base["tasks"]
                        }
                    )
                hits = raw.get("hourly_hits")
                if isinstance(hits, list) and len(hits) == 24:
                    base["hourly_hits"] = [max(0.0, float(x)) for x in hits]
    except Exception:
        logger.debug("idle_scheduler: could not read state, using defaults", exc_info=True)
    return base


def save_state(state: dict[str, Any]) -> None:
    path = _state_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        logger.debug("idle_scheduler: could not persist state", exc_info=True)


def _apply_decay(state: dict[str, Any], today: datetime.date) -> None:
    last_str = str(state.get("last_decay_date") or "")
    try:
        last_date = datetime.date.fromisoformat(last_str)
    except ValueError:
        last_date = today
    days = (today - last_date).days
    if days > 0:
        factor = DAILY_DECAY ** min(days, 30)
        state["hourly_hits"] = [round(v * factor, 3) for v in state["hourly_hits"]]
        state["last_decay_date"] = today.isoformat()


def record_user_activity(now_ts: float | None = None, *, force: bool = False) -> None:
    """Record a real user interaction (throttled to 1 write/min) to learn active hours."""
    global _last_record_mono
    mono = time.monotonic()
    if not force and (mono - _last_record_mono) < ACTIVITY_WRITE_INTERVAL_SEC:
        return
    with _lock:
        if not force and (mono - _last_record_mono) < ACTIVITY_WRITE_INTERVAL_SEC:
            return
        _last_record_mono = mono
        now = now_ts if now_ts is not None else time.time()
        local_dt = datetime.datetime.fromtimestamp(now)
        state = load_state()
        _apply_decay(state, local_dt.date())
        state["hourly_hits"][local_dt.hour] = round(
            state["hourly_hits"][local_dt.hour] + 1.0, 3
        )
        state["last_active_ts"] = now
        save_state(state)


def learned_quiet_hours(hourly_hits: list[float]) -> list[int]:
    """Return the hours (0..23) learned to be low-activity quiet windows."""
    total = sum(hourly_hits)
    if total < 10.0:
        return list(DEFAULT_QUIET_HOURS)
    peak = max(hourly_hits) or 1.0
    threshold = peak * 0.25
    quiet = [h for h, v in enumerate(hourly_hits) if v <= threshold]
    if len(quiet) < 5:
        quiet = sorted(range(24), key=lambda h: (hourly_hits[h], h))[:6]
    return sorted(quiet)


def should_yield_for_user(now_ts: float | None = None) -> bool:
    """True when smart idle is on, yield_on_active is on, and a user was active recently."""
    state = load_state()
    if not state["enabled"] or not state["yield_on_active"]:
        return False
    last_active = float(state.get("last_active_ts") or 0.0)
    if last_active <= 0.0:
        return False
    now = now_ts if now_ts is not None else time.time()
    return (now - last_active) < ACTIVE_YIELD_WINDOW_SEC


def get_status(now_ts: float | None = None) -> dict[str, Any]:
    now = now_ts if now_ts is not None else time.time()
    state = load_state()
    last_active = float(state.get("last_active_ts") or 0.0)
    idle_seconds = max(0, int(now - last_active)) if last_active > 0 else 0
    quiet = learned_quiet_hours(state["hourly_hits"])
    idle_threshold_sec = max(5, int(state["idle_minutes"])) * 60
    currently_idle = last_active > 0 and idle_seconds >= idle_threshold_sec
    return {
        "enabled": bool(state["enabled"]),
        "idle_minutes": int(state["idle_minutes"]),
        "yield_on_active": bool(state["yield_on_active"]),
        "tasks": dict(state["tasks"]),
        "hourly_hits": [round(float(v), 2) for v in state["hourly_hits"]],
        "learned_quiet_hours": quiet,
        "idle_seconds": idle_seconds,
        "currently_idle": currently_idle,
        "currently_yielding": should_yield_for_user(now),
        "last_auto_run_at": (
            datetime.datetime.fromtimestamp(
                state["last_auto_run_ts"], tz=datetime.UTC
            ).isoformat()
            if state["last_auto_run_ts"] > 0
            else None
        ),
        "last_auto_run_summary": str(state.get("last_auto_run_summary") or ""),
    }


def update_settings(patch: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        state = load_state()
        if "enabled" in patch:
            state["enabled"] = bool(patch["enabled"])
        if "yield_on_active" in patch:
            state["yield_on_active"] = bool(patch["yield_on_active"])
        if "idle_minutes" in patch:
            state["idle_minutes"] = max(5, min(240, int(patch["idle_minutes"])))
        if isinstance(patch.get("tasks"), dict):
            for key in (
                "scan_photos",
                "scan_faces",
                "cluster_faces",
                "ai_enrichment",
                "aigc_nsfw_scan",
            ):
                if key in patch["tasks"]:
                    state["tasks"][key] = bool(patch["tasks"][key])
        if patch.get("reset_learning"):
            state["hourly_hits"] = [0.0] * 24
            state["last_decay_date"] = datetime.date.today().isoformat()
        save_state(state)
    return get_status()


def tick_idle_scheduler(now_ts: float | None = None) -> bool:
    """Periodic hook (runs every 60s in the worker pool) to launch idle maintenance."""
    from api.ai_restore import comfyui_launcher
    comfyui_launcher.maybe_shutdown_idle_comfyui(comfyui_launcher.has_active_restore_jobs)
    now = now_ts if now_ts is not None else time.time()
    state = load_state()
    if not state["enabled"]:
        return False

    last_active = float(state.get("last_active_ts") or 0.0)
    if last_active <= 0.0:
        return False

    idle_sec = now - last_active
    min_idle_sec = max(5, int(state["idle_minutes"])) * 60
    if idle_sec < min_idle_sec:
        return False

    last_run = float(state.get("last_auto_run_ts") or 0.0)
    if (now - last_run) < AUTO_RUN_COOLDOWN_SEC:
        return False

    local_hour = datetime.datetime.fromtimestamp(now).hour
    quiet = learned_quiet_hours(state["hourly_hits"])
    extended_idle = idle_sec >= max(3600.0, min_idle_sec * 2)
    if local_hour not in quiet and not extended_idle:
        return False

    from api.models.task_queue import OPEN_STATUSES, QueuedTask

    if QueuedTask.objects.filter(status__in=OPEN_STATUSES).exists():
        return False

    return _enqueue_idle_tasks(state, now)


def _enqueue_idle_tasks(state: dict[str, Any], now: float) -> bool:
    import uuid

    from api.directory_watcher import scan_photos
    from api.faces.classify import cluster_all_faces
    from api.faces.scan import scan_faces
    from api.jobs.queue import enqueue_task
    from api.models.user import User

    tasks = state["tasks"]
    users = list(User.objects.filter(is_active=True).exclude(scan_directory=""))
    if not users:
        return False

    launched: list[str] = []
    for user in users:
        if tasks.get("scan_photos"):
            enqueue_task(scan_photos, user, False, uuid.uuid4(), False)
            launched.append("scan_photos")
        if tasks.get("scan_faces"):
            enqueue_task(scan_faces, user, uuid.uuid4())
            launched.append("scan_faces")
        if tasks.get("cluster_faces"):
            enqueue_task(cluster_all_faces, user, uuid.uuid4())
            launched.append("cluster_faces")
        if tasks.get("ai_enrichment"):
            from api.directory_watcher.ingest_mode import pending_ai_counts
            from api.search.embedding_jobs import batch_calculate_clip_embedding

            counts = pending_ai_counts(user)
            if counts.get("clip", 0) > 0:
                enqueue_task(batch_calculate_clip_embedding, user)
                launched.append("ai_enrichment")
        if tasks.get("aigc_nsfw_scan"):
            from api.review.scanner import pending_review_photos, run_idle_review_batch

            if pending_review_photos(user).exists():
                enqueue_task(run_idle_review_batch, user, 30)
                launched.append("aigc_nsfw_scan")

    if not launched:
        return False

    with _lock:
        fresh = load_state()
        fresh["last_auto_run_ts"] = now
        fresh["last_auto_run_summary"] = ", ".join(sorted(set(launched)))
        save_state(fresh)
    logger.info("idle_scheduler: enqueued idle maintenance tasks: %s", launched)
    return True


class IdleActivityMiddleware:
    """Lightweight middleware that notes real user activity for the idle scheduler."""

    def __init__(self, get_response: Any) -> None:
        self.get_response = get_response

    def __call__(self, request: Any) -> Any:
        path = getattr(request, "path", "") or ""
        if path and not path.startswith(IGNORED_PREFIXES):
            record_user_activity()
        return self.get_response(request)
