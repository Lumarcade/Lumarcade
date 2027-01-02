from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse

from api.models.scopes import private_door_open, set_private_door
from api.models.user import User
from api.vault import access_policy
from api.vault.lock_page import locked_page

LOCKED_MESSAGE = "The private album is locked."
LAN_ONLY_MESSAGE = "私密空间（8001 端口）仅允许本机和家庭局域网访问，禁止通过公网或远程隧道访问。"
RENEW_WINDOW = access_policy.RENEW_WINDOW
ALLOWED_API_PREFIXES = ("/api/auth/", "/api/vault/unlock/")
TUNNEL_NETWORK = access_policy.TUNNEL_NETWORK


def _is_lan_ip(address: str) -> bool:
    return access_policy.is_lan_ip(address)


def _is_lan_only_request(request: HttpRequest) -> bool:
    """Private door (8001) must stay strictly inside loopback / home LAN, never remote tunnels or proxies."""
    return access_policy.is_lan_only_request(request)


def _token_of(request: HttpRequest) -> str | None:
    return access_policy.extract_vault_token(request, allow_cookie=True)


def _request_user(request: HttpRequest) -> User | None:
    """Resolve the signed-in user before AuthenticationMiddleware / DRF run."""
    return access_policy.resolve_request_user(request)


def _grant_valid(token: str | None, user: User | None = None) -> bool:
    return access_policy.is_vault_grant_valid(
        token, user=user, renew_window=RENEW_WINDOW
    )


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
        if not _is_lan_only_request(request):
            return _no_store(
                JsonResponse(
                    {
                        "errors": [
                            {
                                "field": "detail",
                                "message": LAN_ONLY_MESSAGE,
                                "code": "private_door_lan_only",
                            }
                        ]
                    },
                    status=403,
                )
            )
        if _is_api_allowed(request.path):
            return _no_store(self.get_response(request))
        user = _request_user(request)
        if request.path.startswith(("/api/", "/media/")):
            if _grant_valid(_token_of(request), user=user):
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
        if _grant_valid(_token_of(request), user=user):
            return _no_store(self.get_response(request))
        return _no_store(locked_page(request))
