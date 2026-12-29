"""Windows-only fast ingest mode and AI backfill endpoints."""

from __future__ import annotations

from constance import config as site_config
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.directory_watcher.ingest_mode import (
    ai_enrich_schedule_enabled,
    ai_enrich_schedule_hour,
    enqueue_ai_backfill,
    is_fast_ingest_only,
    is_fast_ingest_probe_hdr,
    last_auto_backfill_date,
    pending_ai_counts,
    sync_ai_enrich_schedule,
)
from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.models.scopes import private_door_open
from api.serializers.windows import (
    IngestBackfillResponseSerializer,
    IngestModePatchSerializer,
    IngestModeStatusSerializer,
)


def _build_status(user) -> dict[str, object]:
    return {
        "fast_ingest_only": is_fast_ingest_only(),
        "fast_ingest_probe_hdr": is_fast_ingest_probe_hdr(),
        "ai_enrich_schedule_enabled": ai_enrich_schedule_enabled(),
        "ai_enrich_schedule_hour": ai_enrich_schedule_hour(),
        "last_auto_backfill_date": last_auto_backfill_date(),
        "can_edit": bool(user.is_staff),
        "pending": pending_ai_counts(user),
    }


class IngestModeView(APIView):
    """Read or update fast-ingest settings and pending AI backfill counts."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=IngestModeStatusSerializer)
    def get(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(_build_status(request_user(request)), status=status.HTTP_200_OK)

    @extend_schema(request=IngestModePatchSerializer, responses=IngestModeStatusSerializer)
    def patch(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        user = request_user(request)
        if not user.is_staff:
            raise PermissionDenied("Only administrators can change ingest mode settings.")

        body = parse_body(request, IngestModePatchSerializer)
        schedule_changed = False

        if "fast_ingest_only" in body:
            site_config.FAST_INGEST_ONLY = body["fast_ingest_only"]
        if "fast_ingest_probe_hdr" in body:
            site_config.FAST_INGEST_PROBE_HDR = body["fast_ingest_probe_hdr"]
        if "ai_enrich_schedule_enabled" in body:
            site_config.AI_ENRICH_SCHEDULE_ENABLED = body["ai_enrich_schedule_enabled"]
            schedule_changed = True
        if "ai_enrich_schedule_hour" in body:
            site_config.AI_ENRICH_SCHEDULE_HOUR = body["ai_enrich_schedule_hour"]
            schedule_changed = True

        if schedule_changed:
            sync_ai_enrich_schedule()

        return Response(_build_status(user), status=status.HTTP_200_OK)


class IngestBackfillView(APIView):
    """Trigger incremental AI backfill for the current user's library."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=IngestBackfillResponseSerializer)
    def post(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        result = enqueue_ai_backfill(request_user(request))
        return Response(result, status=status.HTTP_200_OK)
