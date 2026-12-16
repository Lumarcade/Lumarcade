from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.utils import timezone

from api.accounts.cookies import VAULT_GRANT_COOKIE_NAME
from api.models.scopes import private_door_open, set_private_door
from api.vault import unlock
from api.vault.lock_page import locked_page
from api.vault.models import VaultSpace

LOCKED_MESSAGE = "The private album is locked."
RENEW_WINDOW = timedelta(minutes=1)
ALLOWED_API_PREFIXES = ("/api/auth/", "/api/vault/unlock/")


def _token_of(request: HttpRequest) -> str | None:
    return request.headers.get("X-Vault-Token") or request.COOKIES.get(
        VAULT_GRANT_COOKIE_NAME
    )


def _grant_valid(token: str | None) -> bool:
    if not token:
        return False
    space = VaultSpace.objects.filter(grant_hash=unlock.digest(token)).first()
    if space is None or not unlock.grant_valid(space, token, touch=False):
        return False
    expires_at = space.grant_expires_at
    if expires_at is not None and expires_at - timezone.now() < RENEW_WINDOW:
        return unlock.grant_valid(space, token, touch=True)
    return True


def _is_api_allowed(path: str) -> bool:
    return any(path.startswith(prefix) for prefix in ALLOWED_API_PREFIXES)


def _is_asset(path: str) -> bool:
    if path.startswith("/media/"):
        return False
    return "." in path.rsplit("/", 1)[-1]


def _no_store(response: HttpResponse) -> HttpResponse:
    response["Cache-Control"] = "no-store, private"
    response["Pragma"] = "no-cache"
    return response


class PrivateDoorMiddleware:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        port = getattr(settings, "PRIVATE_DOOR_PORT", None)
        if not port or str(port) != request.META.get("SERVER_PORT"):
            return self.get_response(request)
        previous = private_door_open()
        set_private_door(True)
        try:
            return self.dispatch(request)
        finally:
            set_private_door(previous)

    def dispatch(self, request: HttpRequest) -> HttpResponse:
        if _is_api_allowed(request.path):
            return _no_store(self.get_response(request))
        if request.path.startswith("/api/"):
            if _grant_valid(_token_of(request)):
                return _no_store(self.get_response(request))
            return _no_store(
                JsonResponse(
                    {
                        "errors": [
                            {
                                "field": "detail",
                                "message": LOCKED_MESSAGE,
                                "code": "vault_locked",
                            }
                        ]
                    },
                    status=403,
                )
            )
        if _is_asset(request.path):
            return self.get_response(request)
        if _grant_valid(_token_of(request)):
            return _no_store(self.get_response(request))
        return _no_store(locked_page(request))
