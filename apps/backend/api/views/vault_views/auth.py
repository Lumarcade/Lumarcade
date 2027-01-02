"""Private-space authentication, passphrase, gesture, unlock, and lock views."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.accounts.authentication import JWTCookieAuthentication
from api.accounts.cookies import clear_vault_grant_cookie, set_vault_grant_cookie
from api.accounts.throttling import VaultUnlockThrottle
from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.serializers.vault import (
    VaultGestureConfigRequest,
    VaultSetPassphraseRequest,
    VaultStatusResponse,
    VaultUnlockRequest,
    VaultUnlockResponse,
)
from api.vault import unlock
from api.vault.models import VaultSpace
from api.views.vault_views.common import VAULT_TOKEN, _status_payload, token_of


class VaultStatusView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultStatusResponse)
    def get(self, request: Request) -> Response:
        user = request_user(request)
        space = unlock.space_for(user)
        return Response(_status_payload(space, token_of(request)))


class VaultPassphraseView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(request=VaultSetPassphraseRequest, responses=VaultStatusResponse)
    def post(self, request: Request) -> Response:
        user = request_user(request)
        data = parse_body(request, VaultSetPassphraseRequest)
        space = unlock.space_for(user)
        if space.has_passphrase and not space.passphrase_matches(
            data.get("current_passphrase") or ""
        ):
            raise PermissionDenied(
                "The current passphrase is wrong.", code="vault_passphrase_wrong"
            )
        space.set_passphrase(data["passphrase"])
        space.clear_grant()
        response = Response(
            _status_payload(space, None),
            status=status.HTTP_200_OK,
        )
        clear_vault_grant_cookie(response, request)
        return response


class VaultGestureView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[VAULT_TOKEN],
        request=VaultGestureConfigRequest,
        responses=VaultStatusResponse,
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        token = token_of(request)
        space = unlock.require_unlocked(user, token)
        data = parse_body(request, VaultGestureConfigRequest)

        if data.get("clear"):
            space.clear_gesture()
            return Response(_status_payload(space, token), status=status.HTTP_200_OK)

        if "gesture" in data:
            canonical = unlock.normalize_gesture(data["gesture"])
            space.set_gesture(canonical)
            if "enabled" not in data:
                space.gesture_enabled = True
                space.save(update_fields=["gesture_enabled"])

        if "enabled" in data:
            enabled = bool(data["enabled"])
            if enabled and not space.has_gesture:
                raise ValidationError(
                    "Set a gesture before enabling gesture unlock.",
                    code="vault_gesture_missing",
                )
            space.gesture_enabled = enabled
            if not enabled:
                space.default_unlock_method = VaultSpace.UNLOCK_PASSPHRASE
            space.save(update_fields=["gesture_enabled", "default_unlock_method"])

        if "default_unlock_method" in data:
            method = data["default_unlock_method"]
            if method == VaultSpace.UNLOCK_GESTURE and not space.gesture_active:
                raise ValidationError(
                    "Enable gesture unlock before setting it as default.",
                    code="vault_gesture_disabled",
                )
            space.default_unlock_method = method
            space.save(update_fields=["default_unlock_method"])

        return Response(_status_payload(space, token), status=status.HTTP_200_OK)


class VaultUnlockView(APIView):
    authentication_classes = (JWTCookieAuthentication,)
    permission_classes = (IsAuthenticated,)
    throttle_classes = (VaultUnlockThrottle,)

    @extend_schema(request=VaultUnlockRequest, responses=VaultUnlockResponse)
    def post(self, request: Request) -> Response:
        user = request_user(request)
        data = parse_body(request, VaultUnlockRequest)
        space = unlock.space_for(user)
        if space.is_locked_out:
            raise PermissionDenied(
                "Too many wrong attempts; try again later.",
                code="vault_locked_out",
            )
        if "gesture" in data:
            if not space.gesture_active:
                raise PermissionDenied(
                    "Gesture unlock is not enabled.",
                    code="vault_gesture_disabled",
                )
            canonical = unlock.normalize_gesture(data["gesture"])
            if not space.gesture_matches(canonical):
                unlock.record_failure(space)
                raise PermissionDenied(
                    "The gesture is wrong.", code="vault_gesture_wrong"
                )
        elif not space.passphrase_matches(data["passphrase"]):
            unlock.record_failure(space)
            raise PermissionDenied(
                "The passphrase is wrong.", code="vault_passphrase_wrong"
            )
        token = unlock.issue_grant(space)
        response = Response(
            {
                "token": token,
                "expires_at": space.grant_expires_at,
                "unlocked": True,
            }
        )
        set_vault_grant_cookie(response, request, token)
        return response


class VaultLockView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(request=None, responses={204: None})
    def post(self, request: Request) -> Response:
        space = unlock.space_for(request_user(request))
        space.clear_grant()
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_vault_grant_cookie(response, request)
        return response


__all__ = [
    "VaultStatusView",
    "VaultPassphraseView",
    "VaultGestureView",
    "VaultUnlockView",
    "VaultLockView",
]
