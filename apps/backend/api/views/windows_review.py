"""Windows-only AIGC and NSFW review and settings endpoints."""

from __future__ import annotations

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.jobs import idle_scheduler
from api.models.media_review import AigcStatus, MediaReviewSignal, NsfwStatus
from api.models.photo import Photo, trash_photos
from api.models.scopes import private_door_open
from api.review.scanner import NSFW_AUTO_VAULT_THRESHOLD, REVIEW_MIN_SCORE
from api.review.visual_detectors import (
    AIGC_COMPONENT_ID,
    NSFW_COMPONENT_ID,
    is_model_installed,
)
from api.serializers.windows import (
    AigcReviewActionSerializer,
    NsfwReviewActionSerializer,
    ReviewListResponseSerializer,
    ReviewSettingsPatchSerializer,
    ReviewSettingsSerializer,
)
from api.vault.importing import import_photos


def _door_blocked() -> Response | None:
    if private_door_open():
        return Response(
            {"detail": "Not available in private space."},
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def _parse_float(raw: str | None, default: float) -> float:
    if raw is None or raw == "":
        return default
    try:
        return max(0.0, min(1.0, float(raw)))
    except ValueError:
        return default


def _parse_int(raw: str | None, default: int, lo: int, hi: int) -> int:
    if raw is None or raw == "":
        return default
    try:
        return max(lo, min(hi, int(raw)))
    except ValueError:
        return default


def _serialize_signal_page(
    qs: QuerySet[MediaReviewSignal], page: int, page_size: int
) -> dict[str, object]:
    total = qs.count()
    offset = (page - 1) * page_size
    rows = list(qs.select_related("photo")[offset : offset + page_size])
    items = [
        {
            "image_hash": row.photo.image_hash,
            "video": bool(row.photo.video),
            "taken_at": row.photo.exif_timestamp.isoformat() if row.photo.exif_timestamp else None,
            "aigc_score": row.aigc_score,
            "aigc_source": row.aigc_source or "",
            "aigc_peak_frame_score": row.aigc_peak_frame_score,
            "aigc_status": row.aigc_status,
            "nsfw_score": row.nsfw_score,
            "nsfw_status": row.nsfw_status,
        }
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": (offset + len(items)) < total,
    }


def _review_settings_payload(user) -> dict[str, object]:
    state = idle_scheduler.load_state()
    tasks = state.get("tasks") or {}
    return {
        "nsfw_auto_vault_enabled": bool(getattr(user, "nsfw_auto_vault_enabled", False)),
        "nsfw_auto_vault_threshold": NSFW_AUTO_VAULT_THRESHOLD,
        "auto_detect_enabled": bool(tasks.get("aigc_nsfw_scan", True)),
        "aigc_model_installed": is_model_installed(AIGC_COMPONENT_ID),
        "nsfw_model_installed": is_model_installed(NSFW_COMPONENT_ID),
    }


class AigcReviewListView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=ReviewListResponseSerializer)
    def get(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        min_score = _parse_float(request.query_params.get("min_score"), REVIEW_MIN_SCORE)
        review_status = str(request.query_params.get("status") or AigcStatus.PENDING)
        if review_status not in (AigcStatus.PENDING, AigcStatus.CONFIRMED, AigcStatus.IGNORED):
            review_status = AigcStatus.PENDING
        page = _parse_int(request.query_params.get("page"), 1, 1, 10000)
        page_size = _parse_int(request.query_params.get("page_size"), 40, 1, 200)

        qs = MediaReviewSignal.objects.filter(
            photo__owner=user,
            photo__out_of_library=False,
            photo__in_trashcan=False,
            photo__removed=False,
            aigc_score__gte=min_score,
            aigc_status=review_status,
        ).order_by("-aigc_score", "-updated_at")
        return Response(_serialize_signal_page(qs, page, page_size))


class AigcReviewActionView(APIView):
    permission_classes = (IsAuthenticated,)

    def post(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        body = parse_body(request, AigcReviewActionSerializer)
        hashes = body["image_hashes"]
        action = body["action"]

        photos = list(
            Photo.objects.owned_by(user).filter(
                image_hash__in=hashes,
                out_of_library=False,
                in_trashcan=False,
                removed=False,
            )
        )
        photo_ids = [p.pk for p in photos]
        if not photo_ids:
            return Response({"updated": 0})

        if action == "ignore":
            updated = MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                aigc_status=AigcStatus.IGNORED
            )
        elif action == "confirm":
            updated = MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                aigc_status=AigcStatus.CONFIRMED
            )
        elif action == "reset":
            updated = MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                aigc_status=AigcStatus.PENDING
            )
        elif action == "move_to_vault":
            result = import_photos(user, None, photos)
            updated = int(result.get("imported", 0))
        else:  # trash
            updated = trash_photos(Photo.objects.filter(pk__in=photo_ids))

        return Response({"updated": updated, "action": action})


class NsfwReviewListView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=ReviewListResponseSerializer)
    def get(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        min_score = _parse_float(request.query_params.get("min_score"), REVIEW_MIN_SCORE)
        review_status = str(request.query_params.get("status") or NsfwStatus.PENDING)
        if review_status not in (NsfwStatus.PENDING, NsfwStatus.IGNORED):
            review_status = NsfwStatus.PENDING
        page = _parse_int(request.query_params.get("page"), 1, 1, 10000)
        page_size = _parse_int(request.query_params.get("page_size"), 40, 1, 200)

        qs = MediaReviewSignal.objects.filter(
            photo__owner=user,
            photo__out_of_library=False,
            photo__in_trashcan=False,
            photo__removed=False,
            nsfw_score__gte=min_score,
            nsfw_status=review_status,
        ).order_by("-nsfw_score", "-updated_at")
        return Response(_serialize_signal_page(qs, page, page_size))


class NsfwReviewActionView(APIView):
    permission_classes = (IsAuthenticated,)

    def post(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        body = parse_body(request, NsfwReviewActionSerializer)
        hashes = body["image_hashes"]
        action = body["action"]

        photos = list(
            Photo.objects.owned_by(user).filter(
                image_hash__in=hashes,
                out_of_library=False,
                in_trashcan=False,
                removed=False,
            )
        )
        photo_ids = [p.pk for p in photos]
        if not photo_ids:
            return Response({"updated": 0})

        if action == "ignore":
            updated = MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                nsfw_status=NsfwStatus.IGNORED
            )
        elif action == "reset":
            updated = MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                nsfw_status=NsfwStatus.PENDING
            )
        else:  # move_to_vault
            result = import_photos(user, None, photos)
            imported = int(result.get("imported", 0))
            if imported > 0:
                MediaReviewSignal.objects.filter(photo_id__in=photo_ids).update(
                    nsfw_status=NsfwStatus.MOVED_TO_VAULT
                )
            updated = imported

        return Response({"updated": updated, "action": action})


class ReviewSettingsView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=ReviewSettingsSerializer)
    def get(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        return Response(_review_settings_payload(request_user(request)))

    @extend_schema(request=ReviewSettingsPatchSerializer, responses=ReviewSettingsSerializer)
    def patch(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        body = parse_body(request, ReviewSettingsPatchSerializer)

        if "nsfw_auto_vault_enabled" in body:
            user.nsfw_auto_vault_enabled = bool(body["nsfw_auto_vault_enabled"])
            user.save(update_fields=["nsfw_auto_vault_enabled"])

        if "auto_detect_enabled" in body:
            idle_scheduler.update_settings(
                {"tasks": {"aigc_nsfw_scan": bool(body["auto_detect_enabled"])}}
            )

        return Response(_review_settings_payload(user))
