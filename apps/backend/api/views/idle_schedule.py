"""Admin API endpoint for Smart Idle Auto-Scheduler settings and learned activity."""

from __future__ import annotations

from rest_framework.permissions import IsAdminUser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema

from api.serializers import windows as contracts

from api.jobs import idle_scheduler


class IdleScheduleView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(responses=contracts.ScheduleStatus)
    def get(self, request: Request) -> Response:
        return Response(idle_scheduler.get_status())

    @extend_schema(request=contracts.SchedulePatch, responses=contracts.ScheduleStatus)
    def post(self, request: Request) -> Response:
        data = request.data if isinstance(request.data, dict) else {}
        return Response(idle_scheduler.update_settings(data))
