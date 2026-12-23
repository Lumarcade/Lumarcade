import json
import os
import shutil
import socket
import sqlite3
import tempfile
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.migrations.recorder import MigrationRecorder
from django.http import HttpResponse
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from api.models import LongRunningJob
from api.models.thumbnail import GRID_SQUARE_DIR, Thumbnail
from api.drf.exceptions import Conflict
from api.drf.params import parse_query
from api.runtime.release_guard import notes
from api.serializers.diagnostics import DiagnosticsQuery, REPORT_SCHEMA
from api.runtime.db_backup import backup_dir, sqlite_file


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


def _grid_thumbnails_complete(root: Path) -> bool:
    if Thumbnail.objects.exclude(thumbnail_big="").filter(square_thumbnail_250="").exists():
        return False
    grid_dir = root / GRID_SQUARE_DIR
    try:
        with os.scandir(grid_dir) as entries:
            existing = {entry.name for entry in entries if entry.is_file()}
    except OSError:
        return False
    prefix = f"{GRID_SQUARE_DIR}/"
    paths = Thumbnail.objects.exclude(square_thumbnail_250="").values_list(
        "square_thumbnail_250", flat=True
    )
    for rel_path in paths.iterator(chunk_size=1000):
        rel = str(rel_path).replace("\\", "/")
        if rel.startswith(prefix) and "/" not in rel[len(prefix):]:
            if rel[len(prefix):] not in existing:
                return False
        elif not (root / rel).is_file():
            return False
    return True


def valid_backup(path: Path) -> bool:
    """Check a finished standalone snapshot without creating SQLite side files."""
    try:
        if not path.is_file() or path.stat().st_size < 512:
            return False
        if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
            return False
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            return (
                db.execute("PRAGMA quick_check").fetchone() == ("ok",)
                and db.execute("SELECT 1 FROM django_migrations WHERE app='api' LIMIT 1").fetchone() is not None
            )
    except (OSError, sqlite3.Error, ValueError):
        return False


def _migration_check():
    executor = MigrationExecutor(connection)
    return not executor.migration_plan(executor.loader.graph.leaf_nodes())


@lru_cache(maxsize=1)
def _quick_migration_check(alias, applied):
    # The graph is fixed for this process. Cache only the verdict, never a
    # connection or executor. A different applied set forces a fresh plan.
    return _migration_check()


def status(quick=False):
    root = Path(settings.MEDIA_ROOT)
    db = sqlite_file(connection)
    backup_writable = True if db is None else _dir_writable(backup_dir(db))
    details = {}
    if not quick:
        details["更新前备份可用"] = bool(
            db and any(valid_backup(path) for path in backup_dir(db).glob("*.sqlite3"))
        )
    grid_dir_ok = (root / GRID_SQUARE_DIR).is_dir()
    if not quick:
        details["网格缩略图完整"] = grid_dir_ok and _grid_thumbnails_complete(root)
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


class Diagnostics(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(parameters=[DiagnosticsQuery], responses={200: REPORT_SCHEMA})
    def get(self, request):
        options = parse_query(request, DiagnosticsQuery)
        report = status(quick=True) if options["quick"] and not options["export"] else status()
        if any(not isinstance(value, bool) for value in report.values()):
            raise Conflict("无法安全导出诊断报告")
        body = json.dumps(report, ensure_ascii=False, indent=2)
        try:
            notes(body, "diagnostics")
        except ValueError as exc:
            raise Conflict("无法安全导出诊断报告") from exc
        if options["export"]:
            result = HttpResponse(body, content_type="application/json")
            result["Content-Disposition"] = 'attachment; filename="diagnostics.json"'
        else:
            result = Response(report)
        result["Cache-Control"] = "private, no-store"
        return result
