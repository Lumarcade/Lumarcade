"""Admin API endpoint for Smart Idle Auto-Scheduler settings and learned activity."""

from __future__ import annotations

from rest_framework import status
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema

from api.drf.request_user import request_user
from api.jobs import idle_scheduler
from api.models.scopes import private_door_open
from api.serializers import windows as contracts


class IdleScheduleView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(responses=contracts.ScheduleStatus)
    def get(self, request: Request) -> Response:
        return Response(idle_scheduler.get_status())

    @extend_schema(request=contracts.SchedulePatch, responses=contracts.ScheduleStatus)
    def post(self, request: Request) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        return Response(idle_scheduler.update_settings(data))


class IdleRecognitionStatusView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=contracts.IdleRecognitionStatusSerializer)
    def get(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(idle_scheduler.get_idle_recognition_status_for_user(request_user(request)))


class IdleRecognitionRunNowView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=contracts.IdleRecognitionRunNowResponseSerializer)
    def post(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        result = idle_scheduler.trigger_idle_recognition_now(request_user(request))
        return Response(result)
