"""Centralized media access, private door, and vault identity policy.

This module is the single source of truth for distinguishing ordinary library
photos from private-space photos (``out_of_library=True`` or referenced by a
``VaultItem``), validating private-door (8001) LAN and account-bound unlock
grants, adjudicating cross-port media access, and excluding private filesystem
paths from ordinary scanners such as the movie library.

``Photo`` and other model modules that import this file must avoid circular
imports, so references to ``Photo`` (and related sharing modules) are kept
lazy inside functions that need them.
"""

from __future__ import annotations

import ipaddress
import os
from collections.abc import Iterable
from datetime import timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any

from django.conf import settings
from django.contrib.auth import get_user
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from api.accounts.authentication import JWTCookieAuthentication
from api.accounts.cookies import VAULT_GRANT_COOKIE_NAME
from api.models.scopes import private_door_open
from api.models.user import User
from api.photos.paths import resolves_inside
from api.vault import storage as vault_storage
from api.vault import unlock
from api.vault.models import VaultItem, VaultSpace

if TYPE_CHECKING:
    from api.models.photo import Photo

RENEW_WINDOW = timedelta(minutes=1)
TUNNEL_NETWORK = ipaddress.ip_network("100.64.0.0/10")


# ---------------------------------------------------------------------------
# Private ownership & queryset filtering
# ---------------------------------------------------------------------------


def _resolve_photo_ref(prefix: str, photo_ref: str | None) -> str:
    if photo_ref is not None:
        return photo_ref
    if not prefix:
        return "pk"
    if prefix == "photo__":
        return "photo_id"
    return f"{prefix}pk"


def vault_linked_photo_exists(photo_ref: str = "pk") -> Exists:
    """``Exists`` subquery matching rows referenced by any ``VaultItem``."""
    return Exists(VaultItem.objects.filter(photo_id=OuterRef(photo_ref)))


def library_only_photo_q(prefix: str = "", photo_ref: str | None = None) -> Q:
    """``Q`` matching ordinary library photos (neither out_of_library nor vault-linked)."""
    resolved_ref = _resolve_photo_ref(prefix, photo_ref)
    return Q(**{f"{prefix}out_of_library": False}) & ~vault_linked_photo_exists(
        resolved_ref
    )


def private_owned_photo_q(prefix: str = "", photo_ref: str | None = None) -> Q:
    """``Q`` matching private-space photos (out_of_library or vault-linked)."""
    resolved_ref = _resolve_photo_ref(prefix, photo_ref)
    return Q(**{f"{prefix}out_of_library": True}) | vault_linked_photo_exists(
        resolved_ref
    )


def exclude_private_photos(
    qs: QuerySet[Any],
    *,
    prefix: str = "",
    photo_ref: str | None = None,
) -> QuerySet[Any]:
    """Filter ``qs`` to exclude both ``out_of_library=True`` and vault-linked photos."""
    resolved_ref = _resolve_photo_ref(prefix, photo_ref)
    return qs.filter(**{f"{prefix}out_of_library": False}).exclude(
        vault_linked_photo_exists(resolved_ref)
    )


def exclude_vault_linked_photos(
    qs: QuerySet[Any], *, photo_ref: str = "pk"
) -> QuerySet[Any]:
    """Filter ``qs`` to exclude photos referenced by any ``VaultItem``."""
    return qs.exclude(vault_linked_photo_exists(photo_ref))


def scope_photos_for_door(
    qs: QuerySet[Any],
    *,
    private_door: bool | None = None,
    include_vault_linked_in_private: bool = False,
) -> QuerySet[Any]:
    """Scope a ``Photo`` queryset to the active door (8000 library vs 8001 private)."""
    is_private = private_door_open() if private_door is None else private_door
    if not is_private:
        return exclude_private_photos(qs)
    if include_vault_linked_in_private:
        return qs.filter(private_owned_photo_q())
    return qs.filter(out_of_library=True)


def vault_linked_photo_ids(photo_ids: Iterable[Any]) -> set[Any]:
    """Batch-fetch photo IDs from ``photo_ids`` that are linked to any ``VaultItem``."""
    ids = [photo_id for photo_id in photo_ids if photo_id is not None]
    if not ids:
        return set()
    return set(
        VaultItem.objects.filter(photo_id__in=ids).values_list("photo_id", flat=True)
    )


def is_photo_private(
    photo: Photo, *, vault_linked_ids: set[Any] | None = None
) -> bool:
    """Whether ``photo`` belongs to the private domain."""
    if photo.out_of_library:
        return True
    if vault_linked_ids is not None:
        return photo.pk in vault_linked_ids
    return VaultItem.objects.filter(photo_id=photo.pk).exists()


# ---------------------------------------------------------------------------
# Private door (8001) LAN & account-bound grant verification
# ---------------------------------------------------------------------------


def is_lan_ip(address: str) -> bool:
    """True only for loopback or RFC1918/ULA private addresses, never CGNAT tunnels."""
    try:
        parsed = ipaddress.ip_address(address.strip())
    except ValueError:
        return False
    if parsed in TUNNEL_NETWORK:
        return False
    return parsed.is_loopback or parsed.is_private


def is_lan_only_request(request: HttpRequest) -> bool:
    """Private door (8001) must stay strictly inside loopback / home LAN."""
    if request.META.get("HTTP_CF_CONNECTING_IP"):
        return False
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        first_hop = forwarded.split(",", 1)[0].strip()
        if not is_lan_ip(first_hop):
            return False
    return is_lan_ip(request.META.get("REMOTE_ADDR", ""))


def extract_vault_token(
    request: HttpRequest, *, allow_cookie: bool = True
) -> str | None:
    """Read the vault unlock grant from ``X-Vault-Token`` (or optionally cookie)."""
    header = request.headers.get("X-Vault-Token")
    if header or not allow_cookie:
        return header
    return request.COOKIES.get(VAULT_GRANT_COOKIE_NAME)


def resolve_request_user(request: HttpRequest) -> User | None:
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


def is_vault_grant_valid(
    token: str | None,
    *,
    user: User | None = None,
    renew_window: timedelta | None = RENEW_WINDOW,
) -> bool:
    """Check whether ``token`` is a live grant bound to ``user`` (when supplied).

    Preserves 1.9.0.28 throttled renewal: only renews when remaining TTL falls
    below ``renew_window`` (and ``unlock.grant_valid`` applies its own interval).
    """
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
    if (
        renew_window is not None
        and expires_at is not None
        and expires_at - timezone.now() < renew_window
    ):
        return unlock.grant_valid(space, token, touch=True, user=user)
    return True


def is_private_sandbox_allowed(
    request: HttpRequest, *, block_port_8000_when_unconfigured: bool = True
) -> bool:
    """Whether the current request arrived through the private door (8001)."""
    door_port = getattr(settings, "PRIVATE_DOOR_PORT", None)
    if door_port:
        return private_door_open()
    if block_port_8000_when_unconfigured:
        return str(request.META.get("SERVER_PORT") or "") != "8000"
    return True


def require_private_sandbox_door(
    request: HttpRequest, *, block_port_8000_when_unconfigured: bool = True
) -> None:
    """Raise ``PermissionDenied(code='vault_locked')`` outside the private door."""
    if not is_private_sandbox_allowed(
        request,
        block_port_8000_when_unconfigured=block_port_8000_when_unconfigured,
    ):
        raise PermissionDenied("The private album is locked.", code="vault_locked")


# ---------------------------------------------------------------------------
# Cross-port media access adjudication
# ---------------------------------------------------------------------------


def photo_allowed_in_door(
    photo: Photo,
    *,
    private_door: bool | None = None,
    is_private: bool | None = None,
) -> bool:
    """True if ``photo`` belongs on the active port (private on 8001, library on 8000)."""
    door_private = private_door_open() if private_door is None else private_door
    private = is_photo_private(photo) if is_private is None else is_private
    return private if door_private else not private


def evaluate_media_door_access(
    photo: Photo,
    user: User | None,
    *,
    private_door: bool | None = None,
    is_private: bool | None = None,
) -> bool | None:
    """Adjudicate cross-port media access for ``(photo, user)``.

    Returns:
      - ``True``: private door (8001) and authenticated owner accessing a private photo.
      - ``False``: cross-port mismatch, anonymous on 8001, or non-owner on 8001.
      - ``None``: library door (8000) and ordinary library photo; caller proceeds with
        normal owner / share / public checks.
    """
    door_private = private_door_open() if private_door is None else private_door
    private = is_photo_private(photo) if is_private is None else is_private
    if door_private:
        if not private:
            return False
        if not (isinstance(user, User) and user.is_authenticated):
            return False
        return photo.owner_id == user.pk
    if private:
        return False
    return None


def can_access_photo_media(
    photo: Photo,
    user: User | None,
    *,
    private_door: bool | None = None,
    allow_shared: bool = True,
    allow_public: bool = False,
    original: bool = False,
) -> bool:
    """End-to-end media access decision for ``photo`` under the specified door."""
    decision = evaluate_media_door_access(photo, user, private_door=private_door)
    if decision is not None:
        return decision

    from api.models.photo import Photo as PhotoModel
    from api.sharing.indirect import indirect_grants

    if isinstance(user, User) and user.is_authenticated:
        if photo.owner_id == user.pk:
            return True
        if allow_shared:
            if PhotoModel.objects.shown().shared_with(user).filter(pk=photo.pk).exists():
                return True
            grant = indirect_grants(user, [photo.pk]).get(photo.pk)
            if grant is not None and (grant.originals or not original):
                return True
            if PhotoModel.objects.in_shared_libraries(user).filter(pk=photo.pk).exists():
                return True

    if allow_public:
        not_hidden_or_gone = (
            not photo.hidden and not photo.in_trashcan and not photo.removed
        )
        if photo.public and not_hidden_or_gone:
            return True
        if not_hidden_or_gone:
            from api.models.album_user import AlbumUserPhoto
            from api.models.album_user_share import AlbumUserShare
            from api.models.photo_share import PhotoShare

            if (
                PhotoShare.objects.filter(photo_id=photo.pk)
                .filter(PhotoShare.active_q())
                .exists()
            ):
                return True
            if (
                AlbumUserPhoto.objects.of_album_owner()
                .filter(photo_id=photo.pk)
                .filter(AlbumUserShare.active_q("albumuser__share__"))
                .exists()
            ):
                return True
    return False


# ---------------------------------------------------------------------------
# Private filesystem path exclusion (movie library & scanner)
# ---------------------------------------------------------------------------


def norm_path_variants(path: str) -> set[str]:
    """Normalized ``realpath`` and ``abspath`` variants for cross-platform matching."""
    if not path:
        return set()
    return {
        os.path.normcase(os.path.realpath(path)),
        os.path.normcase(os.path.abspath(path)),
    }


def forbidden_media_roots() -> list[str]:
    """Directories that ordinary library scanners (e.g. movies) must never index."""
    roots = [
        str(vault_storage.vault_root()),
        str(Path(settings.BASE_DATA) / "db"),
        str(Path(settings.BASE_DATA)),
    ]
    db_name = str(settings.DATABASES.get("default", {}).get("NAME") or "")
    if (
        db_name
        and db_name != ":memory:"
        and not db_name.startswith("file:")
        and os.path.isabs(db_name)
    ):
        roots.append(str(Path(db_name).resolve().parent))
    return roots


def private_media_paths() -> set[str]:
    """All normalized filesystem paths currently owned by the private space."""
    from api.models.photo import Photo as PhotoModel

    blocked: set[str] = set()
    queries = (
        VaultItem.objects.exclude(source_path="").values_list("source_path", flat=True),
        VaultItem.objects.exclude(photo__main_file__isnull=True).values_list(
            "photo__main_file__path", flat=True
        ),
        PhotoModel.objects.filter(out_of_library=True)
        .exclude(main_file__isnull=True)
        .values_list("main_file__path", flat=True),
        PhotoModel.objects.filter(out_of_library=True)
        .exclude(files__path__isnull=True)
        .values_list("files__path", flat=True),
    )
    for qs in queries:
        for path in qs:
            if path:
                blocked.update(norm_path_variants(str(path)))
    return blocked


def is_private_media_path(
    file_path: str, blocked_paths: set[str] | None = None
) -> bool:
    """True when ``file_path`` lies in a forbidden root or belongs to a private item."""
    if not file_path:
        return True
    base_data = str(Path(settings.BASE_DATA))
    for forbidden in forbidden_media_roots():
        if forbidden == base_data:
            continue
        if resolves_inside(file_path, forbidden):
            return True
    blocked = private_media_paths() if blocked_paths is None else blocked_paths
    return bool(norm_path_variants(file_path) & blocked)
