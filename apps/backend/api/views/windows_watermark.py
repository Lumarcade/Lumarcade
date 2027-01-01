"""Windows-only image watermark detection & non-destructive removal endpoints."""

from __future__ import annotations

import os
from typing import Any

from drf_spectacular.utils import extend_schema
from PIL import Image
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.models import Photo
from api.models.scopes import private_door_open
from api.photos import watermark
from api.serializers.windows import (
    WatermarkDetectResponseSerializer,
    WatermarkRemoveRequestSerializer,
    WatermarkRemoveResponseSerializer,
)


def _load_editable_image_photo(request: Request, image_hash: str) -> tuple[Photo | None, Response | None]:
    if private_door_open():
        return None, Response(
            {"detail": "Not available in private space."},
            status=status.HTTP_403_FORBIDDEN,
        )
    photo = (
        Photo.objects.select_related("main_file")
        .filter(image_hash=image_hash, owner=request_user(request))
        .first()
    )
    if photo is None or photo.out_of_library or photo.in_trashcan:
        raise NotFound("Photo not found.")
    if photo.video:
        return None, Response(
            {"detail": "Watermark removal is only supported for images, not videos."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not photo.main_file or not os.path.isfile(photo.main_file.path):
        raise NotFound("Photo file missing on disk.")
    return photo, None


class WatermarkDetectView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=WatermarkDetectResponseSerializer)
    def post(self, request: Request, image_hash: str) -> Response:
        photo, error_resp = _load_editable_image_photo(request, image_hash)
        if error_resp is not None or photo is None:
            return error_resp  # type: ignore[return-value]
        result = watermark.detect_watermark_regions(photo.main_file.path)
        return Response(result)


class WatermarkRemoveView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(request=WatermarkRemoveRequestSerializer, responses=WatermarkRemoveResponseSerializer)
    def post(self, request: Request, image_hash: str) -> Response:
        photo, error_resp = _load_editable_image_photo(request, image_hash)
        if error_resp is not None or photo is None:
            return error_resp  # type: ignore[return-value]

        body: dict[str, Any] = parse_body(request, WatermarkRemoveRequestSerializer)
        mask_png_base64 = str(body.get("mask_png_base64") or "").strip() or None
        regions = list(body.get("regions") or [])
        mode = str(body.get("mode") or "auto")
        save = bool(body.get("save", False))

        with Image.open(photo.main_file.path) as img:
            width, height = img.size

        try:
            mask_u8 = watermark.build_mask(width, height, mask_png_base64=mask_png_base64, regions=regions)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        cleaned_rgb, engine_used, fallback_reason = watermark.inpaint_image(
            photo.main_file.path,
            mask_u8,
            mode=mode,
        )
        preview_data_url = watermark.encode_preview_data_url(cleaned_rgb)

        saved = False
        new_image_hash: str | None = None
        output_filename: str | None = None
        if save:
            out_path, new_photo = watermark.save_cleaned_copy(request_user(request), photo, cleaned_rgb)
            saved = True
            output_filename = out_path.name
            new_image_hash = getattr(new_photo, "image_hash", None)

        return Response(
            {
                "preview_data_url": preview_data_url,
                "engine_used": engine_used,
                "lama_installed": watermark.is_lama_installed(),
                "fallback_reason": fallback_reason,
                "saved": saved,
                "new_image_hash": new_image_hash,
                "output_filename": output_filename,
            }
        )
