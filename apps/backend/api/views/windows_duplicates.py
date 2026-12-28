"""Windows-only duplicate quick scan and group metadata endpoints."""

from __future__ import annotations

from uuid import UUID

from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.duplicates.quick_scan import quick_scan_duplicates
from api.models.duplicate import Duplicate
from api.models.scopes import private_door_open
from api.serializers.windows import (
    DuplicateMetaPatch,
    DuplicateMetaResponse,
    QuickDuplicateScanRequest,
    QuickDuplicateScanResponse,
)


class QuickDuplicateScanView(APIView):
    """Run synchronous metadata-only quick duplicate scan on the main library."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=QuickDuplicateScanRequest,
        responses=QuickDuplicateScanResponse,
    )
    def post(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        body = parse_body(request, QuickDuplicateScanRequest)
        result = quick_scan_duplicates(
            request_user(request),
            mode=body["mode"],
            dry_run=body["dry_run"],
        )
        return Response(result, status=status.HTTP_200_OK)


class DuplicateMetaView(APIView):
    """Update user note and manual tags on an owned main-library duplicate group."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=DuplicateMetaPatch,
        responses=DuplicateMetaResponse,
    )
    def patch(self, request: Request, pk: UUID) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        user = request_user(request)
        duplicate = Duplicate.objects.owned_by(user).filter(pk=pk).first()
        if duplicate is None:
            raise NotFound("Duplicate group not found")
        if not duplicate.photos.filter(
            out_of_library=False, removed=False, hidden=False
        ).exists():
            raise NotFound("Duplicate group not found")

        body = parse_body(request, DuplicateMetaPatch)
        update_fields: list[str] = []
        if "note" in body:
            raw_note = body["note"]
            cleaned_note = raw_note.strip() if isinstance(raw_note, str) else None
            duplicate.note = cleaned_note or None
            update_fields.append("note")
        if "user_tags" in body:
            duplicate.user_tags = body["user_tags"]
            update_fields.append("user_tags")
        if update_fields:
            update_fields.append("updated_at")
            duplicate.save(update_fields=update_fields)

        return Response(
            {
                "id": str(duplicate.id),
                "note": duplicate.note,
                "user_tags": list(duplicate.user_tags or []),
                "match_reasons": list(duplicate.match_reasons or []),
            },
            status=status.HTTP_200_OK,
        )
