"""Private-space (8001) isolated sandbox tools: duplicates, watermark, AI restore, OCR, review."""

from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from api.drf.params import parse_body
from api.serializers.vault import (
    VaultAIRestoreJobStatusResponse,
    VaultAIRestoreStartRequest,
    VaultAIRestoreStartResponse,
    VaultDuplicateGroupResponse,
    VaultDuplicatesResolveRequest,
    VaultDuplicatesResolveResponse,
    VaultDuplicatesResponse,
    VaultItemResponse,
    VaultOcrEntryResponse,
    VaultOcrListResponse,
    VaultOcrScanResponse,
    VaultReviewActionRequest,
    VaultReviewActionResponse,
    VaultReviewEntryResponse,
    VaultReviewListResponse,
    VaultReviewScanResponse,
    VaultSandboxScanRequest,
    VaultWatermarkRemoveResponse,
)
from api.serializers.windows import (
    ComfyUIStartResponse,
    WatermarkDetectResponseSerializer,
    WatermarkRemoveRequestSerializer,
)
from api.vault import sandbox_tools, storage, unlock
from api.vault.models import VaultItem
from api.views.vault_views.common import (
    VAULT_TOKEN,
    VaultSandboxAPIView,
    _load_vault_photo_item,
    _render_item_payload,
    _require_private_sandbox,
    _watermark_impl,
)


class VaultDuplicatesView(VaultSandboxAPIView):
    """Detect exact and visual near-duplicates strictly inside the user's private space."""

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultDuplicatesResponse)
    def get(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        raw_threshold = request.query_params.get("threshold")
        try:
            threshold = int(raw_threshold) if raw_threshold not in (None, "") else 10
        except ValueError:
            threshold = 10
        include_visual = str(request.query_params.get("visual", "true")).lower() not in (
            "0",
            "false",
            "no",
        )
        raw_async = request.query_params.get("async")
        async_mode: bool | None = None
        if raw_async is not None:
            async_mode = str(raw_async).strip().lower() in ("1", "true", "yes")
        result = sandbox_tools.find_vault_duplicates(
            user,
            threshold=threshold,
            include_visual=include_visual,
            async_mode=async_mode,
        )
        if result["groups"]:
            thumb_names = storage.existing_thumb_names(user.pk)
            grant_hash = unlock.space_for(user).grant_hash
            serialized_groups = [
                VaultDuplicateGroupResponse(
                    {
                        "group_id": group["group_id"],
                        "match_type": group["match_type"],
                        "recommended_keep_id": group["recommended_keep_id"],
                        "items": [
                            _render_item_payload(
                                item, thumb_names, grant_hash=grant_hash
                            )
                            for item in group["items"]
                        ],
                        "total_size": group["total_size"],
                        "reclaimable_size": group["reclaimable_size"],
                    }
                ).data
                for group in result["groups"]
            ]
        else:
            serialized_groups = []
        return Response(
            {
                "groups": serialized_groups,
                "total_groups": result["total_groups"],
                "total_reclaimable_size": result["total_reclaimable_size"],
                "scanning": bool(result.get("scanning", False)),
                "scanned_count": int(result.get("scanned_count", 0)),
                "total_candidates": int(result.get("total_candidates", 0)),
            }
        )


class VaultDuplicatesResolveView(VaultSandboxAPIView):
    """Move redundant vault duplicate items into the private trash only."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultDuplicatesResolveRequest,
        responses=VaultDuplicatesResolveResponse,
    )
    def post(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        data = parse_body(request, VaultDuplicatesResolveRequest)
        trashed = sandbox_tools.resolve_vault_duplicates(
            user,
            trash_ids=data["trash_ids"],
            keep_id=data.get("keep_id"),
        )
        return Response({"trashed": trashed})


class VaultItemWatermarkDetectView(VaultSandboxAPIView):
    """Detect watermark candidate regions on a single private-space photo."""

    @extend_schema(parameters=[VAULT_TOKEN], responses=WatermarkDetectResponseSerializer)
    def post(self, request: Request, item_id: int) -> Response:
        user = _require_private_sandbox(request)
        _, src_path = _load_vault_photo_item(user, item_id)
        wm = _watermark_impl()
        return Response(wm.detect_watermark_regions(str(src_path)))


class VaultItemWatermarkRemoveView(VaultSandboxAPIView):
    """Inpaint a private-space photo and optionally save the result strictly inside vault."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=WatermarkRemoveRequestSerializer,
        responses=VaultWatermarkRemoveResponse,
    )
    def post(self, request: Request, item_id: int) -> Response:
        from PIL import Image

        user = _require_private_sandbox(request)
        item, src_path = _load_vault_photo_item(user, item_id)
        wm = _watermark_impl()
        body: dict[str, Any] = parse_body(request, WatermarkRemoveRequestSerializer)
        mask_png_base64 = str(body.get("mask_png_base64") or "").strip() or None
        regions = list(body.get("regions") or [])
        mode = str(body.get("mode") or "auto")
        save = bool(body.get("save", False))

        with Image.open(src_path) as img:
            width, height = img.size

        try:
            mask_u8 = wm.build_mask(
                width, height, mask_png_base64=mask_png_base64, regions=regions
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        cleaned_rgb, engine_used, fallback_reason = wm.inpaint_image(
            str(src_path), mask_u8, mode=mode
        )
        preview_data_url = wm.encode_preview_data_url(cleaned_rgb)

        saved = False
        new_item_payload = None
        if save:
            new_item = sandbox_tools.save_vault_cleaned_image(user, item, cleaned_rgb)
            saved = True
            new_item_payload = VaultItemResponse(
                _render_item_payload(
                    new_item, grant_hash=unlock.space_for(user).grant_hash
                )
            ).data

        return Response(
            {
                "preview_data_url": preview_data_url,
                "engine_used": engine_used,
                "lama_installed": wm.is_lama_installed(),
                "fallback_reason": fallback_reason,
                "saved": saved,
                "new_item": new_item_payload,
            }
        )


class VaultComfyUIStartView(VaultSandboxAPIView):
    """Ensure local ComfyUI is running for private-space AI restoration."""

    @extend_schema(parameters=[VAULT_TOKEN], request=None, responses=ComfyUIStartResponse)
    def post(self, request: Request) -> Response:
        _require_private_sandbox(request)
        from api.ai_restore import comfyui_launcher

        return Response(comfyui_launcher.ensure_comfyui_running())


class VaultItemAIRestoreStartView(VaultSandboxAPIView):
    """Start an isolated vault-only AI restoration job (never writes to LongRunningJob)."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultAIRestoreStartRequest,
        responses=VaultAIRestoreStartResponse,
    )
    def post(self, request: Request, item_id: int) -> Response:
        user = _require_private_sandbox(request)
        item = (
            VaultItem.objects.owned_by(user)
            .filter(pk=item_id, trashed_at__isnull=True)
            .select_related("photo")
            .first()
        )
        if item is None:
            raise NotFound("item not found")
        data = parse_body(request, VaultAIRestoreStartRequest)
        try:
            started = sandbox_tools.start_vault_ai_restore(user, item, data)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(started, status=status.HTTP_202_ACCEPTED)


class VaultAIRestoreJobStatusView(VaultSandboxAPIView):
    """Poll status of a user's isolated vault-only AI restoration job."""

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultAIRestoreJobStatusResponse)
    def get(self, request: Request, job_id: str) -> Response:
        user = _require_private_sandbox(request)
        job = sandbox_tools.get_vault_ai_restore_job(user, job_id)
        if job is None:
            raise NotFound("job not found")
        return Response(job)


class VaultOcrView(VaultSandboxAPIView):
    """Search extracted OCR text strictly inside the user's private space."""

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultOcrListResponse)
    def get(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        album_raw = request.query_params.get("album_id")
        album_id: int | None = None
        if album_raw not in (None, ""):
            try:
                album_id = int(album_raw)
            except ValueError as exc:
                raise ValidationError({"album_id": "Must be an integer."}) from exc
        try:
            page = max(1, int(request.query_params.get("page", "1")))
        except ValueError:
            page = 1
        try:
            page_size = max(1, min(200, int(request.query_params.get("page_size", "48"))))
        except ValueError:
            page_size = 48
        data = sandbox_tools.list_vault_ocr(
            user,
            q=str(request.query_params.get("q") or ""),
            album_id=album_id,
            page=page,
            page_size=page_size,
        )
        if data["rows"]:
            thumb_names = storage.existing_thumb_names(user.pk)
            grant_hash = unlock.space_for(user).grant_hash
            items = [
                VaultOcrEntryResponse(
                    {
                        "item": _render_item_payload(
                            row["item"], thumb_names, grant_hash=grant_hash
                        ),
                        "snippet": row["snippet"],
                        "scanned_at": row["scanned_at"],
                    }
                ).data
                for row in data["rows"]
            ]
        else:
            items = []
        return Response(
            {
                "items": items,
                "total": data["total"],
                "scanned_count": data["scanned_count"],
                "unscanned_count": data["unscanned_count"],
                "has_more": data["has_more"],
            }
        )


class VaultOcrScanView(VaultSandboxAPIView):
    """Manually trigger local OCR on private-space items into sandbox_meta.json."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultSandboxScanRequest,
        responses=VaultOcrScanResponse,
    )
    def post(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        data = parse_body(request, VaultSandboxScanRequest)
        result = sandbox_tools.scan_vault_ocr(
            user,
            item_ids=data.get("item_ids") or None,
            album_id=data.get("album_id"),
            limit=data["limit"],
            force=data["force"],
        )
        return Response(result)


class VaultReviewListView(VaultSandboxAPIView):
    """List manual local AIGC review signals stored strictly inside the user's vault."""

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultReviewListResponse)
    def get(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        review_status = (
            str(request.query_params.get("status") or "pending").strip().lower()
        )
        if review_status not in ("pending", "confirmed", "ignored", "all"):
            review_status = "pending"
        raw_min = request.query_params.get("min_score")
        try:
            min_score = float(raw_min) if raw_min not in (None, "") else 0.30
        except ValueError:
            min_score = 0.30
        album_raw = request.query_params.get("album_id")
        album_id: int | None = None
        if album_raw not in (None, ""):
            try:
                album_id = int(album_raw)
            except ValueError as exc:
                raise ValidationError({"album_id": "Must be an integer."}) from exc
        try:
            page = max(1, int(request.query_params.get("page", "1")))
        except ValueError:
            page = 1
        try:
            page_size = max(1, min(200, int(request.query_params.get("page_size", "48"))))
        except ValueError:
            page_size = 48
        data = sandbox_tools.list_vault_review(
            user,
            review_status=review_status,
            min_score=min_score,
            album_id=album_id,
            page=page,
            page_size=page_size,
        )
        if data["rows"]:
            thumb_names = storage.existing_thumb_names(user.pk)
            grant_hash = unlock.space_for(user).grant_hash
            items = [
                VaultReviewEntryResponse(
                    {
                        "item": _render_item_payload(
                            row["item"], thumb_names, grant_hash=grant_hash
                        ),
                        "aigc_score": row["aigc_score"],
                        "aigc_source": row["aigc_source"],
                        "aigc_status": row["aigc_status"],
                        "scanned_at": row["scanned_at"],
                    }
                ).data
                for row in data["rows"]
            ]
        else:
            items = []
        return Response(
            {
                "items": items,
                "total": data["total"],
                "unscanned_count": data["unscanned_count"],
                "aigc_model_installed": data["aigc_model_installed"],
                "has_more": data["has_more"],
            }
        )


class VaultReviewScanView(VaultSandboxAPIView):
    """Manually trigger local AIGC detection on private-space items into sandbox_meta.json."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultSandboxScanRequest,
        responses=VaultReviewScanResponse,
    )
    def post(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        data = parse_body(request, VaultSandboxScanRequest)
        result = sandbox_tools.scan_vault_review(
            user,
            item_ids=data.get("item_ids") or None,
            album_id=data.get("album_id"),
            limit=data["limit"],
            force=data["force"],
        )
        return Response(result)


class VaultReviewActionView(VaultSandboxAPIView):
    """Confirm/ignore/reset a vault review signal or move the item to private trash."""

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultReviewActionRequest,
        responses=VaultReviewActionResponse,
    )
    def post(self, request: Request) -> Response:
        user = _require_private_sandbox(request)
        data = parse_body(request, VaultReviewActionRequest)
        updated = sandbox_tools.action_vault_review(
            user,
            item_ids=data["item_ids"],
            action=data["action"],
        )
        return Response({"updated": updated, "action": data["action"]})


__all__ = [
    "VaultDuplicatesView",
    "VaultDuplicatesResolveView",
    "VaultItemWatermarkDetectView",
    "VaultItemWatermarkRemoveView",
    "VaultComfyUIStartView",
    "VaultItemAIRestoreStartView",
    "VaultAIRestoreJobStatusView",
    "VaultOcrView",
    "VaultOcrScanView",
    "VaultReviewListView",
    "VaultReviewScanView",
    "VaultReviewActionView",
]
