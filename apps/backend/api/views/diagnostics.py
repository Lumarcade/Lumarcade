import json
import shutil
import socket
import tempfile
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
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
    paths = Thumbnail.objects.exclude(square_thumbnail_250="").values_list(
        "square_thumbnail_250", flat=True
    )
    for rel_path in paths.iterator(chunk_size=1000):
        if not (root / str(rel_path)).is_file():
            return False
    return True


def status():
    root = Path(settings.MEDIA_ROOT)
    executor = MigrationExecutor(connection)
    db = sqlite_file(connection)
    backup_writable = True if db is None else _dir_writable(backup_dir(db))
    backup_available = bool(db and any(backup_dir(db).glob("*.sqlite3")))
    grid_dir_ok = (root / GRID_SQUARE_DIR).is_dir()
    grid_complete = grid_dir_ok and _grid_thumbnails_complete(root)
    migrated = not executor.migration_plan(executor.loader.graph.leaf_nodes())
    media_ok = root.is_dir()
    disk_ok = shutil.disk_usage(root if root.exists() else Path.cwd()).free > 2**30
    core_healthy = all(
        (
            migrated,
            media_ok,
            disk_ok,
            backup_writable,
            grid_dir_ok,
            grid_complete,
        )
    )
    return {
        "当前服务可用": True,
        "普通图库运行健康": core_healthy,
        "备份目录可写": backup_writable,
        "更新前备份可用": backup_available,
        "网格缩略图目录可用": grid_dir_ok,
        "网格缩略图完整": grid_complete,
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
        report = status()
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
