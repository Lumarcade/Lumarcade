"""API views for on-demand optional component downloads."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema, extend_schema_field
from rest_framework import serializers, status
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.optional_components import manager


@extend_schema_field({"type": "string", "format": "slug"})
class ComponentKeyField(serializers.SlugField):
    pass


class OptionalComponentSerializer(serializers.Serializer):
    id = ComponentKeyField()
    name = serializers.CharField()
    description = serializers.CharField()
    source_url = serializers.CharField()
    estimated_size_mb = serializers.FloatField()
    kind = serializers.ChoiceField(choices=("binary", "archive", "service"))
    status = serializers.ChoiceField(
        choices=(
            "not_installed",
            "configured_offline",
            "downloading",
            "verifying",
            "installed",
            "error",
            "cancelled",
        )
    )
    downloaded_bytes = serializers.IntegerField()
    total_bytes = serializers.IntegerField()
    percent = serializers.IntegerField()
    installed_path = serializers.CharField(allow_null=True)
    error = serializers.CharField(allow_null=True)
    can_auto_start = serializers.BooleanField(required=False)
    managed_running = serializers.BooleanField(required=False)


class OptionalComponentListSerializer(serializers.Serializer):
    components = OptionalComponentSerializer(many=True)


class OptionalComponentInstallSerializer(serializers.Serializer):
    source_url = serializers.CharField(required=False)
    sha256 = serializers.CharField(required=False)


class OptionalComponentListView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=OptionalComponentListSerializer)
    def get(self, request: Request) -> Response:
        return Response({"components": manager.list_components()})


class OptionalComponentInstallView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(request=OptionalComponentInstallSerializer, responses=OptionalComponentSerializer)
    def post(self, request: Request, component_id: str) -> Response:
        try:
            body = request.data if isinstance(request.data, dict) else {}
            state = manager.start_install(
                component_id,
                source_url_override=body.get("source_url"),
                expected_sha256=body.get("sha256"),
            )
        except KeyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return Response(state)


class OptionalComponentCancelView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(request=None, responses=OptionalComponentSerializer)

    def post(self, request: Request, component_id: str) -> Response:
        try:
            state = manager.cancel_install(component_id)
        except KeyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return Response(state)


class OptionalComponentDeleteView(APIView):
    permission_classes = (IsAdminUser,)

    @extend_schema(responses=OptionalComponentSerializer)
    def delete(self, request: Request, component_id: str) -> Response:
        try:
            state = manager.uninstall_component(component_id)
        except KeyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return Response(state)
