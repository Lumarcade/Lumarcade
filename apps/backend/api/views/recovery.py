"""Administrator-only controls. Never return file contents, internal paths or errors."""

import os
import threading
from contextlib import ExitStack
from pathlib import Path

from django.conf import settings
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.jobs import db_backup_job as jobs, queue
from api.models.scopes import private_door_open
from api.serializers.windows import RecoveryRequest, RecoveryResponse
from librephotos import recovery


class LibraryAdmin(IsAdminUser):
    def has_permission(self, request, view):
        return (
            super().has_permission(request, view)
            and request.user.is_superuser
            and not private_door_open()
            and request.META.get("SERVER_PORT")
            not in {"8001", str(getattr(settings, "PRIVATE_DOOR_PORT", ""))}
        )


def stage_restore(lock, root, policy, source, name):
    with lock:
        try:
            folder = (
                recovery.local(root)
                if source == "local"
                else recovery.remote(root, policy["target"])
            )
            recovery.prepare(root, folder, name)
        except Exception:
            recovery.status(root, restore="failed")


class Recovery(APIView):
    permission_classes = (LibraryAdmin,)

    @extend_schema(responses=RecoveryResponse)
    def get(self, request):
        if not jobs.full_support():
            return Response(status=409)
        root = Path(settings.BASE_DATA)
        state = recovery.status(root)
        if (
            queue.has_open_tasks(jobs.run_full_backup)
            and state.get("backup") != "running"
        ):
            state["backup"] = "queued"
        return Response(
            {
                **jobs.policy(),
                "state": state,
                "points": recovery.points(recovery.local(root)),
            },
            headers={"Cache-Control": "no-store"},
        )

    @extend_schema(request=RecoveryRequest, responses=RecoveryResponse)
    def post(self, request):
        data = parse_body(request, RecoveryRequest)
        if not jobs.full_support():
            return Response(status=409)
        root = Path(settings.BASE_DATA)
        policy = jobs.policy()
        action = data["action"]
        if action == "list":
            try:
                folder = (
                    recovery.local(root)
                    if data["source"] == "local"
                    else recovery.remote(root, policy["target"])
                )
                return Response({"points": recovery.points(folder)})
            except OSError, ValueError:
                return Response(status=409)
        try:
            with ExitStack() as lock:
                lock.enter_context(recovery.exclusive(root))
                if (root / recovery.PENDING).exists():
                    return Response(status=409)
                if action == "save":
                    target = data["target"]
                    if target and (
                        not Path(target).is_absolute()
                        or ".." in Path(target).parts
                        or Path(target).is_relative_to(root)
                    ):
                        return Response(status=400)
                    recovery.write(
                        root,
                        recovery.POLICY,
                        {k: data[k] for k in ("enabled", "keep", "target")},
                    )
                    jobs.ensure_daily_schedule()
                elif action == "backup":
                    if not queue.has_open_tasks(jobs.run_full_backup):
                        queue.enqueue_task(jobs.run_full_backup)
                elif action == "restore":
                    if os.environ.get("LUMARCADE_RECOVERY_HOST") != str(
                        os.getpid()
                    ) or not recovery.POINT.fullmatch(data["point"]):
                        return Response(status=400)
                    recovery.status(root, restore="checking")
                    held = lock.pop_all()
                    try:
                        threading.Thread(
                            target=stage_restore,
                            args=(held, root, policy, data["source"], data["point"]),
                            daemon=True,
                        ).start()
                    except RuntimeError:
                        held.close()
                        recovery.status(root, restore="failed")
                        return Response(status=409)
                    return Response({"state": {"restore": "checking"}}, status=202)
        except OSError, ValueError:
            return Response(status=409)
        return self.get(request)
