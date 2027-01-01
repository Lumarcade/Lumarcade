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
DEFAULT_QUIET_HOURS = [2, 3, 4, 5, 6]
ACTIVITY_WRITE_INTERVAL_SEC = 60.0
ACTIVE_YIELD_WINDOW_SEC = 300.0
AUTO_RUN_COOLDOWN_SEC = 6 * 3600.0
DAILY_DECAY = 0.90

_lock = threading.Lock()
_last_record_mono = 0.0

IGNORED_PREFIXES = (
    "/api/jobs",
    "/api/rqavailable",
    "/api/serverstats",
    "/api/admin/idle-schedule",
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
