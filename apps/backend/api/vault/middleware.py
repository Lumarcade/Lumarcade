from __future__ import annotations

import ipaddress
from collections.abc import Callable
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.utils import timezone

from api.accounts.authentication import JWTCookieAuthentication
from api.accounts.cookies import VAULT_GRANT_COOKIE_NAME
from api.models.scopes import private_door_open, set_private_door
from api.models.user import User
from api.vault import unlock
from api.vault.lock_page import locked_page
from api.vault.models import VaultSpace

LOCKED_MESSAGE = "The private album is locked."
LAN_ONLY_MESSAGE = "私密空间（8001 端口）仅允许本机和家庭局域网访问，禁止通过公网或远程隧道访问。"
RENEW_WINDOW = timedelta(minutes=1)
ALLOWED_API_PREFIXES = ("/api/auth/", "/api/vault/unlock/")
TUNNEL_NETWORK = ipaddress.ip_network("100.64.0.0/10")


def _is_lan_ip(address: str) -> bool:
    try:
        parsed = ipaddress.ip_address(address.strip())
    except ValueError:
        return False
    if parsed in TUNNEL_NETWORK:
        return False
    return parsed.is_loopback or parsed.is_private


def _is_lan_only_request(request: HttpRequest) -> bool:
    """Private door (8001) must stay strictly inside loopback / home LAN, never remote tunnels or proxies."""
    if request.META.get("HTTP_CF_CONNECTING_IP"):
        return False
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        first_hop = forwarded.split(",", 1)[0].strip()
        if not _is_lan_ip(first_hop):
            return False
    return _is_lan_ip(request.META.get("REMOTE_ADDR", ""))


def _token_of(request: HttpRequest) -> str | None:
    return request.headers.get("X-Vault-Token") or request.COOKIES.get(
        VAULT_GRANT_COOKIE_NAME
    )


def _request_user(request: HttpRequest) -> User | None:
    """Resolve the signed-in user before AuthenticationMiddleware / DRF run."""
    forced = getattr(request, "_force_auth_user", None)
    if isinstance(forced, User) and forced.is_authenticated:
        return forced
    existing = getattr(request, "user", None)
    if isinstance(existing, User) and existing.is_authenticated:
        return existing
    auth = JWTCookieAuthentication()
    try:
        raw_token = auth.header_token(request)
    except Exception:
        return None
    if raw_token is not None:
        try:
            authenticated, _ = auth.authenticate_token(raw_token)
        except Exception:
            return None
        if isinstance(authenticated, User) and authenticated.is_authenticated:
            return authenticated
        return None
    cookie_token = auth.cookie_token(request)
    if cookie_token is not None:
        try:
            authenticated, _ = auth.authenticate_token(cookie_token)
            if isinstance(authenticated, User) and authenticated.is_authenticated:
                return authenticated
        except Exception:
            pass
    if hasattr(request, "session"):
        session_user = get_user(request)
        if isinstance(session_user, User) and session_user.is_authenticated:
            return session_user
    return None


def _grant_valid(token: str | None, user: User | None = None) -> bool:
    if not token:
        return False
    space = VaultSpace.objects.filter(grant_hash=unlock.digest(token)).first()
    if space is None:
        return False
    if user is not None and space.user_id != user.pk:
        return False
    if not unlock.grant_valid(space, token, touch=False, user=user):
        return False
    expires_at = space.grant_expires_at
    if expires_at is not None and expires_at - timezone.now() < RENEW_WINDOW:
        return unlock.grant_valid(space, token, touch=True, user=user)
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
