"""API views for on-demand optional component downloads."""

from __future__ import annotations

from rest_framework import status
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.optional_components import manager


class OptionalComponentListView(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request: Request) -> Response:
        return Response({"components": manager.list_components()})


class OptionalComponentInstallView(APIView):
    permission_classes = (IsAdminUser,)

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

    def post(self, request: Request, component_id: str) -> Response:
        try:
            state = manager.cancel_install(component_id)
        except KeyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return Response(state)


class OptionalComponentDeleteView(APIView):
    permission_classes = (IsAdminUser,)

    def delete(self, request: Request, component_id: str) -> Response:
        try:
            state = manager.uninstall_component(component_id)
        except KeyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        return Response(state)
