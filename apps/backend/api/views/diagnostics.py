import json
import os
import shutil
import socket
import threading
import tempfile
import uuid
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.migrations.loader import MigrationLoader
from django.db.migrations.recorder import MigrationRecorder
from django.utils import timezone
from django.http import HttpResponse
from drf_spectacular.utils import extend_schema
from rest_framework import status as http_status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.exceptions import Conflict
from api.drf.params import parse_query
from api.models import LongRunningJob
from api.models.thumbnail import GRID_SQUARE_DIR, Thumbnail
from api.runtime.db_backup import backup_dir, sqlite_file
from api.runtime.release_guard import notes
from api.serializers.diagnostics import (
    REPORT_SCHEMA,
    DeepDiagnosticsJobSerializer,
    DiagnosticsQuery,
    DiagnosticsStateSerializer,
)
from librephotos.backup_verify import verify_backup_file

_DEEP_JOBS: dict[str, dict[str, Any]] = {}
_DEEP_JOBS_LOCK = threading.Lock()
_MAX_DEEP_JOBS = 16
# System-wide, admin-only, in-memory snapshot for this standalone process.
_latest_complete: dict[str, Any] | None = None


def _running_job() -> dict[str, Any] | None:
    """Caller holds _DEEP_JOBS_LOCK."""
    return next((j for j in _DEEP_JOBS.values() if j["status"] == "running"), None)


def _completed(report: dict[str, bool]) -> dict[str, Any]:
    return {
        "status": "completed", "phase": "done",
        "done": 1, "total": 1, "report": report, "checked_at": timezone.now().isoformat(),
    }


def listening(port):
    if not port:
        return False
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=0.4):
            return True
    except (ValueError, OSError):
        return False


def _dir_writable(path: Path) -> bool:
    target = path
    while not target.exists():
        if target.parent == target:
            return False
        target = target.parent
    if not target.is_dir():
        return False
    try:
        with tempfile.NamedTemporaryFile(dir=target, prefix=".diag-", delete=True):
            return True
    except OSError:
        return False


@lru_cache(maxsize=1)
def _known_api_migrations() -> set[str]:
    loader = MigrationLoader(None, load=True)
    return {name for app, name in loader.disk_migrations if app == "api"}


def _grid_thumbnails_complete(
    root: Path,
    *,
    on_progress: Callable[[int, int], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> bool:
    if Thumbnail.objects.exclude(thumbnail_big="").filter(square_thumbnail_250="").exists():
        return False
    grid_dir = root / GRID_SQUARE_DIR
    try:
        with os.scandir(grid_dir) as entries:
            existing = {entry.name for entry in entries if entry.is_file()}
    except OSError:
        return False
    prefix = f"{GRID_SQUARE_DIR}/"
    qs = Thumbnail.objects.exclude(square_thumbnail_250="")
    total = qs.count() if on_progress is not None else 0
    if on_progress is not None:
        on_progress(0, total)
    paths = qs.values_list("square_thumbnail_250", flat=True)
    done = 0
    for rel_path in paths.iterator(chunk_size=1000):
        if cancel_event is not None and cancel_event.is_set():
            return False
        rel = str(rel_path).replace("\\", "/")
        if rel.startswith(prefix) and "/" not in rel[len(prefix) :]:
            if rel[len(prefix) :] not in existing:
                return False
        elif not (root / rel).is_file():
            return False
        done += 1
        if on_progress is not None and (done % 200 == 0 or done == total):
            on_progress(done, total)
    return True


def valid_backup(path: Path) -> bool:
    """Check a finished standalone snapshot without creating SQLite side files."""
    return verify_backup_file(path, known_api_migrations=_known_api_migrations()).ok


def _migration_check():
    executor = MigrationExecutor(connection)
    return not executor.migration_plan(executor.loader.graph.leaf_nodes())


@lru_cache(maxsize=1)
def _quick_migration_check(alias, applied):
    # The graph is fixed for this process. Cache only the verdict, never a
    # connection or executor. A different applied set forces a fresh plan.
    return _migration_check()


def status(
    quick=False,
    *,
    on_progress: Callable[[str, int, int], None] | None = None,
    cancel_event: threading.Event | None = None,
):
    root = Path(settings.MEDIA_ROOT)
    db = sqlite_file(connection)
    backup_writable = True if db is None else _dir_writable(backup_dir(db))
    details: dict[str, bool] = {}
    grid_dir_ok = (root / GRID_SQUARE_DIR).is_dir()
    if not quick:
        if on_progress is not None:
            on_progress("thumbnails", 0, 0)
        thumb_ok = grid_dir_ok and _grid_thumbnails_complete(
            root,
            on_progress=(
                (lambda done, total: on_progress("thumbnails", done, total))
                if on_progress is not None
                else None
            ),
            cancel_event=cancel_event,
        )
        if cancel_event is not None and cancel_event.is_set():
            return {}
        details["网格缩略图完整"] = thumb_ok

        backup_paths = list(backup_dir(db).glob("*.sqlite3")) if db else []
        if on_progress is not None:
            on_progress("backups", 0, len(backup_paths))
        backup_ok = False
        for idx, path in enumerate(backup_paths, start=1):
            if cancel_event is not None and cancel_event.is_set():
                return {}
            if valid_backup(path):
                backup_ok = True
                if on_progress is not None:
                    on_progress("backups", len(backup_paths), len(backup_paths))
                break
            if on_progress is not None:
                on_progress("backups", idx, len(backup_paths))
        details["更新前备份可用"] = bool(db and backup_ok)

    if on_progress is not None:
        on_progress("finalize", 0, 1)
    if quick:
        applied = frozenset(MigrationRecorder(connection).applied_migrations())
        migrated = _quick_migration_check(connection.alias, applied)
    else:
        migrated = _migration_check()
    media_ok = root.is_dir()
    disk_ok = shutil.disk_usage(root if root.exists() else Path.cwd()).free > 2**30
    core_healthy = all(
        (
            migrated,
            media_ok,
            disk_ok,
            backup_writable,
            grid_dir_ok,
            details.get("网格缩略图完整", True),
        )
    )
    return {
        "当前服务可用": True,
        ("基础检查通过（未核验备份与缩略图文件）" if quick else "普通图库运行健康"): core_healthy,
        "备份目录可写": backup_writable,
        **details,
        "网格缩略图目录可用": grid_dir_ok,
        "存在待完成任务": LongRunningJob.objects.filter(finished=False).exists(),
        "存在失败任务": LongRunningJob.objects.filter(failed=True).exists(),
        "数据库迁移完成": migrated,
        "媒体目录可用": media_ok,
        "磁盘剩余超过 1 GiB": disk_ok,
        "私密端口监听": listening(getattr(settings, "PRIVATE_DOOR_PORT", None)),
        "AI 默认端口监听": listening(8188),
    }


def _validate_report(report: dict[str, bool]) -> None:
    if not report or any(not isinstance(value, bool) for value in report.values()):
        raise Conflict("无法安全导出诊断报告")
    body = json.dumps(report, ensure_ascii=False, indent=2)
    try:
        notes(body, "diagnostics")
    except ValueError as exc:
        raise Conflict("无法安全导出诊断报告") from exc


def _serialize_deep_job(job: dict[str, Any]) -> dict[str, Any]:
    return {
        "job_id": job["job_id"],
        "status": job["status"],
        "phase": job["phase"],
        "done": job["done"],
        "total": job["total"],
        "report": job["report"],
        "checked_at": job.get("checked_at"),
    }


def _update_deep_job(job_id: str, **fields: Any) -> None:
    global _latest_complete
    with _DEEP_JOBS_LOCK:
        job = _DEEP_JOBS.get(job_id)
        if job is None:
            return
        if job["status"] == "cancelled" and fields.get("status") != "cancelled":
            return
        job.update(fields)
        if job["status"] == "completed":
            _latest_complete = _serialize_deep_job(job)


def _run_deep_job(job_id: str) -> None:
    with _DEEP_JOBS_LOCK:
        job = _DEEP_JOBS.get(job_id)
        if job is None:
            return
        cancel_event: threading.Event = job["cancel_event"]

    try:
        report = status(
            quick=False,
            on_progress=lambda phase, done, total: _update_deep_job(
                job_id, phase=phase, done=done, total=total
            ),
            cancel_event=cancel_event,
        )
        if cancel_event.is_set():
            _update_deep_job(job_id, status="cancelled", phase="done")
            return
        _validate_report(report)
        _update_deep_job(job_id, **_completed(report))
    except Exception:
        _update_deep_job(job_id, status="failed", phase="done")
    finally:
        connection.close()


def _start_deep_thread(job_id: str) -> None:
    thread = threading.Thread(
        target=_run_deep_job,
        args=(job_id,),
        name=f"diagnostics-deep-{job_id[:8]}",
        daemon=True,
    )
    thread.start()


def _create_deep_job() -> dict[str, Any]:
    job_id = uuid.uuid4().hex
    job: dict[str, Any] = {
        "job_id": job_id,
        "status": "running",
        "phase": "queued",
        "done": 0,
        "total": 0,
        "report": None,
        "cancel_event": threading.Event(),
    }
    with _DEEP_JOBS_LOCK:
        current = _running_job()
        if current:
            return _serialize_deep_job(current)
        while len(_DEEP_JOBS) >= _MAX_DEEP_JOBS:
            oldest = next(iter(_DEEP_JOBS))
            _DEEP_JOBS.pop(oldest, None)
        _DEEP_JOBS[job_id] = job
        snapshot = _serialize_deep_job(job)
    try:
        _start_deep_thread(job_id)
    except Exception:
        _update_deep_job(job_id, status="failed", phase="done")
        raise
    return snapshot


class Diagnostics(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(parameters=[DiagnosticsQuery], responses={200: REPORT_SCHEMA})
    def get(self, request):
        global _latest_complete
        options = parse_query(request, DiagnosticsQuery)
        if options["quick"] and not options["export"]:
            report = status(quick=True)
            _validate_report(report)
            result = Response(report)
        else:
            with _DEEP_JOBS_LOCK:
                snapshot = _latest_complete if options["export"] else None
                if snapshot is None and _running_job():
                    raise Conflict("深度核验正在进行中")
            if snapshot is None:
                report = status()
                _validate_report(report)
                with _DEEP_JOBS_LOCK:
                    snapshot = {"job_id": uuid.uuid4().hex, **_completed(report)}
                    _latest_complete = snapshot
            if options["export"]:
                _validate_report(snapshot["report"])
                body = json.dumps(
                    {"checked_at": snapshot["checked_at"], "report": snapshot["report"]},
                    ensure_ascii=False, indent=2,
                )
                result = HttpResponse(body, content_type="application/json")
                result["Content-Disposition"] = 'attachment; filename="diagnostics.json"'
            else:
                result = Response(snapshot["report"])
        result["Cache-Control"] = "private, no-store"
        return result


class DiagnosticsDeepStartView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(responses={200: DiagnosticsStateSerializer})
    def get(self, request):
        with _DEEP_JOBS_LOCK:
            current = _running_job()
            payload = _serialize_deep_job(current) if current else _latest_complete
        response = Response({"job": payload})
        response["Cache-Control"] = "private, no-store"
        return response

    @extend_schema(request=None, responses={202: DeepDiagnosticsJobSerializer})
    def post(self, request):
        payload = _create_deep_job()
        response = Response(payload, status=http_status.HTTP_202_ACCEPTED)
        response["Cache-Control"] = "private, no-store"
        return response


class DiagnosticsDeepStatusView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(responses={200: DeepDiagnosticsJobSerializer})
    def get(self, request, job_id: str):
        with _DEEP_JOBS_LOCK:
            job = _DEEP_JOBS.get(job_id)
            if job is None:
                raise NotFound("诊断任务不存在")
            payload = _serialize_deep_job(job)
        response = Response(payload)
        response["Cache-Control"] = "private, no-store"
        return response


class DiagnosticsDeepCancelView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(request=None, responses={200: DeepDiagnosticsJobSerializer})
    def post(self, request, job_id: str):
        with _DEEP_JOBS_LOCK:
            job = _DEEP_JOBS.get(job_id)
            if job is None:
                raise NotFound("诊断任务不存在")
            job["cancel_event"].set()
            if job["status"] == "running":
                job["status"] = "cancelled"
                job["phase"] = "done"
            payload = _serialize_deep_job(job)
        response = Response(payload)
        response["Cache-Control"] = "private, no-store"
        return response
