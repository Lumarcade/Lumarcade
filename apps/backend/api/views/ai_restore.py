"""API views for optional ComfyUI AI temporal restoration."""

from __future__ import annotations

from typing import Any

from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema

from api.serializers import windows as contracts

from api.ai_restore import comfyui_client, comfyui_launcher, config, processor
from api.ai_restore.job import run_ai_restore_job
from api.jobs.start import start_job
from api.serializers.job import JobStartedResponseSerializer
from api.models import LongRunningJob, Photo
from api.models.scopes import private_door_open


def _is_admin(request: Request) -> bool:
    return bool(request.user and (request.user.is_staff or request.user.is_superuser))


class ComfyUIStartView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(request=None, responses=contracts.ComfyUIStartResponse)
    def post(self, request: Request) -> Response:
        if private_door_open():
            return Response({"detail": "Not available in private space."}, status=status.HTTP_403_FORBIDDEN)
        return Response(comfyui_launcher.ensure_comfyui_running())


class AIRestoreConfigView(APIView):
    """Read or update ComfyUI AI restoration settings."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=contracts.RestoreConfig)
    def get(self, request: Request) -> Response:
        if _is_admin(request):
            return Response(config.get_admin_config())
        return Response(config.get_public_config())

    @extend_schema(request=contracts.RestorePatch, responses=contracts.RestoreConfig)
    def post(self, request: Request) -> Response:
        if not _is_admin(request):
            return Response(
                {"detail": "Only admins can update AI restore settings."},
                status=status.HTTP_403_FORBIDDEN,
            )
        patch = request.data if isinstance(request.data, dict) else {}
        try:
            updated = config.update_config(patch)
        except (TypeError, ValueError) as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(updated)


class AIRestoreTestView(APIView):
    """Check connectivity and GPU stats of a ComfyUI server."""

    permission_classes = (IsAdminUser,)

    @extend_schema(request=contracts.RestoreConnection, responses=contracts.RestoreReachability)
    def post(self, request: Request) -> Response:
        body = request.data if isinstance(request.data, dict) else {}
        raw_url = body.get("comfyui_url")
        if raw_url is None or str(raw_url).strip() == "":
            raw_url = config.load_config().get("comfyui_url")
        try:
            url = config.validate_comfyui_url(str(raw_url or ""))
        except ValueError as exc:
            return Response({"reachable": False, "error": str(exc), "devices": []})
        return Response(comfyui_client.check_connection(url))


class AIRestoreStartView(APIView):
    """Queue a non-destructive AI temporal restoration job for a photo or video."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(request=contracts.RestoreStart, responses=JobStartedResponseSerializer)
    def post(self, request: Request) -> Response:
        cfg = config.load_config()
        if not cfg.get("enabled"):
            return Response(
                {"detail": "AI Restore is currently disabled."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        body = request.data if isinstance(request.data, dict) else {}
        image_hash = str(body.get("image_hash") or "").strip()
        if not image_hash:
            return Response(
                {"detail": "image_hash is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        photo = get_object_or_404(Photo, image_hash=image_hash, owner=request.user)

        try:
            region_raw = body.get("region")
            if region_raw is not None and not isinstance(region_raw, dict):
                raise ValueError("region must be an object.")
            region = processor.clamp_region(region_raw)

            resolution = int(body.get("resolution") or cfg["default_resolution"])
            if resolution not in config.ALLOWED_RESOLUTIONS:
                raise ValueError(
                    f"resolution must be one of {config.ALLOWED_RESOLUTIONS}."
                )
            frames = int(body.get("frames") or cfg["default_frames"])
            if frames < 1 or frames > 241:
                raise ValueError("frames must be between 1 and 241.")
            fps = int(body.get("fps") or cfg["default_fps"])
            if fps < 1 or fps > 60:
                raise ValueError("fps must be between 1 and 60.")
            start_time = float(body.get("start_time") or 0.0)
            if start_time < 0:
                raise ValueError("start_time must be non-negative.")
        except (TypeError, ValueError) as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        params: dict[str, Any] = {
            "region": region,
            "resolution": resolution,
            "frames": frames,
            "fps": fps,
            "start_time": start_time,
            "prompt": str(body.get("prompt") or cfg["default_prompt"]).strip(),
            "negative_prompt": str(
                body.get("negative_prompt") or cfg["default_negative_prompt"]
            ).strip(),
        }
        if body.get("seed") is not None:
            try:
                params["seed"] = int(body["seed"])
            except (TypeError, ValueError):
                pass

        return start_job(
            request.user,
            LongRunningJob.JOB_AI_RESTORE,
            run_ai_restore_job,
            request.user.id,
            photo.image_hash,
            params,
            description="AI Restore",
        )


class AIRestoreJobStatusView(APIView):
    """Poll progress and result of a user's AI restoration job."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=contracts.RestoreStatus)
    def get(self, request: Request, job_id: str) -> Response:
        job = get_object_or_404(
            LongRunningJob, job_id=job_id, started_by=request.user,
            job_type=LongRunningJob.JOB_AI_RESTORE,
        )
        res = job.result if isinstance(job.result, dict) else {}
        return Response(
            {
                "job_id": job.job_id,
                "finished": job.finished,
                "failed": job.failed,
                "cancelled": job.cancelled,
                "progress_current": job.progress_current,
                "progress_target": job.progress_target,
                "progress_step": job.progress_step,
                "result": res,
                "error": res.get("error"),
            }
        )
