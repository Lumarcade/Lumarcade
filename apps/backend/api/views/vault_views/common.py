"""Shared helpers, constants, and base view for private-space HTTP endpoints."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any

from django.http import HttpResponseBase
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from api.drf.params import parse_query
from api.drf.request_user import request_user
from api.mime import JPEG_EXTENSION
from api.models.photo import Photo
from api.models.user import User
from api.photos import watermark
from api.photos.paths import library_roots
from api.serializers.vault import VaultMediaQuery
from api.vault import access_policy, importing, lifecycle, media, sandbox_tools, storage, unlock
from api.vault import thumbnails as vault_thumbnails
from api.vault.models import VaultAlbum, VaultItem, VaultSpace

VAULT_TOKEN = OpenApiParameter(
    "X-Vault-Token",
    OpenApiTypes.STR,
    OpenApiParameter.HEADER,
    required=False,
    description="The grant from /api/vault/unlock/.",
)
MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024


def _facade() -> Any:
    return sys.modules.get("api.views.vault")


def _facade_attr(name: str, default: Any) -> Any:
    mod = _facade()
    return getattr(mod, name, default) if mod is not None else default


def token_of(request: Request) -> str | None:
    return access_policy.extract_vault_token(request, allow_cookie=False)


def require_media(request: Request, item_id: int, kind: str) -> tuple[User, VaultItem]:
    """The item, for a request that carries its media signature or the caller's grant.

    ``<img>`` and ``<video>`` cannot send ``X-Vault-Token``, so a signed address
    (``api.vault.media``) is accepted instead: it names this item and this owner
    and expires, and cannot be moved to another item, another account or the
    other kind of file. Deleting still needs the grant, never a signature.

    The grant is checked before any item is looked up, so another account
    holding someone's grant gets the locked-space 403, not a hint about ids.
    """
    signature = parse_query(request, VaultMediaQuery).get("sig") or None
    if signature is None:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        return user, item_of(user, item_id)
    signed = media.verify(signature, kind)
    if signed is None or signed[0] != item_id:
        raise PermissionDenied(
            "This media link is not valid.", code="vault_bad_signature"
        )
    signed_in = request.user
    if isinstance(signed_in, User) and signed_in.pk != signed[1]:
        raise PermissionDenied(
            "This media link belongs to another account.", code="vault_bad_signature"
        )
    item = VaultItem.objects.filter(pk=item_id).first()
    if item is None or item.owner_id != signed[1]:
        raise NotFound("item not found")
    return item.owner, item


def album_of(user: User, album_id: int) -> VaultAlbum:
    album = VaultAlbum.objects.owned_by(user).filter(pk=album_id).first()
    if album is None:
        raise NotFound("album not found")
    return album


def item_of(user: User, item_id: int) -> VaultItem:
    item = VaultItem.objects.owned_by(user).filter(pk=item_id).first()
    if item is None:
        raise NotFound("item not found")
    return item


def album_payload(album: VaultAlbum, item_count: int) -> dict[str, Any]:
    return {
        "id": album.pk,
        "title": album.title,
        "item_count": item_count,
        "created_at": album.created_at,
    }


def _require_private_sandbox(request: Request) -> User:
    """Strictly gate private sandbox endpoints to unlocked 8001 requests only."""
    access_policy.require_private_sandbox_door(request)
    user = request_user(request)
    unlock.require_unlocked(user, token_of(request))
    return user


class VaultSandboxAPIView(APIView):
    """Base view for 8001 private sandbox tools: always returns Cache-Control: no-store."""

    permission_classes = (IsAuthenticated,)

    def finalize_response(
        self, request: Request, response: HttpResponseBase, *args: Any, **kwargs: Any
    ) -> HttpResponseBase:
        finalized = super().finalize_response(request, response, *args, **kwargs)
        finalized["Cache-Control"] = "no-store, private"
        finalized["Pragma"] = "no-cache"
        return finalized


def _filter_and_sort_vault_items(qs: Any, request: Request, *, trashed: bool) -> Any:
    """Filter by media_type and sort by created_at/size/duration (asc/desc)."""
    qs = qs.select_related("photo")
    media_type = str(request.query_params.get("media_type") or "all").strip().lower()
    if media_type == VaultItem.PHOTO:
        qs = qs.filter(media_type=VaultItem.PHOTO)
    elif media_type == VaultItem.VIDEO:
        qs = qs.filter(media_type=VaultItem.VIDEO)

    raw_sort = request.query_params.get("sort")
    sort_by = str(raw_sort or "").strip().lower()
    order = str(request.query_params.get("order") or "desc").strip().lower()
    ascending = order == "asc"

    if not sort_by:
        return (
            qs.order_by("-trashed_at", "-id")
            if trashed
            else qs.order_by("-created_at", "-id")
        )
    if sort_by == "size":
        return qs.order_by("size", "id") if ascending else qs.order_by("-size", "-id")
    if sort_by == "duration":
        items = list(qs)
        if ascending:
            items.sort(
                key=lambda item: (
                    (d := sandbox_tools._item_duration_seconds(item)) is None,
                    d or 0.0,
                    item.pk,
                )
            )
        else:
            items.sort(
                key=lambda item: (
                    (d := sandbox_tools._item_duration_seconds(item)) is None,
                    -(d or 0.0),
                    -item.pk,
                )
            )
        return items
    return (
        qs.order_by("created_at", "id")
        if ascending
        else qs.order_by("-created_at", "-id")
    )


def item_payload(
    item: VaultItem,
    thumb_names: set[str] | None = None,
    *,
    grant_hash: str | None = None,
) -> dict[str, Any]:
    if thumb_names is None:
        has_thumb = storage.thumb_path(item.owner_id, item.stored_name).exists()
    else:
        has_thumb = f"{item.stored_name}{JPEG_EXTENSION}" in thumb_names
    return {
        "id": item.pk,
        "album_id": item.album_id,
        "name": item.name,
        "media_type": item.media_type,
        "size": item.size,
        "created_at": item.created_at,
        "trashed_at": item.trashed_at,
        "has_library_photo": bool(item.photo_id or item.source_path),
        "has_thumb": has_thumb,
        "thumb_url": media.media_url(item, media.THUMB, grant_hash=grant_hash)
        if has_thumb
        else None,
        "file_url": media.media_url(item, media.FILE, grant_hash=grant_hash),
        "duration_seconds": sandbox_tools._item_duration_seconds(item),
    }


def _render_item_payload(
    item: VaultItem,
    thumb_names: set[str] | None = None,
    *,
    grant_hash: str | None = None,
) -> dict[str, Any]:
    """Dispatch through ``api.views.vault.item_payload`` so tests patching the facade work."""
    fn = _facade_attr("item_payload", item_payload)
    return fn(item, thumb_names, grant_hash=grant_hash)


def _status_payload(space: VaultSpace, token: str | None) -> dict[str, Any]:
    return {
        "has_passphrase": space.has_passphrase,
        "unlocked": space.has_passphrase
        and unlock.grant_valid(space, token, touch=False),
        "expires_at": space.grant_expires_at if space.grant_active() else None,
        "has_gesture": space.has_gesture,
        "gesture_enabled": space.gesture_enabled,
        "default_unlock_method": space.effective_default_unlock_method,
    }


def _resolve_target_folder(user: User, raw: str | None) -> Path | None:
    """Validate an optional upload destination folder inside the user's library roots."""
    if not raw or not raw.strip():
        return None
    candidate = Path(raw.strip()).resolve()
    roots = [Path(root).resolve() for root in library_roots(user)]
    for root in roots:
        if candidate == root or root in candidate.parents:
            return candidate
    raise ValidationError({"target_folder": "Folder must be inside your library."})


def _store_upload(user: User, album: VaultAlbum | None, request: Request) -> VaultItem:
    upload = request.FILES.get("file")
    if upload is None:
        raise ValidationError({"file": "Attach a file."})
    if upload.size <= 0 or upload.size > MAX_UPLOAD_BYTES:
        raise ValidationError({"file": "The file is empty or too large."})
    target_folder = _resolve_target_folder(user, request.data.get("target_folder"))
    item_model = _facade_attr("VaultItem", VaultItem)
    return lifecycle.store_upload(
        user,
        album,
        upload=upload,
        target_folder=target_folder,
        create_vault_item=item_model.objects.create,
    )


class _VaultItemFailureSerializer(serializers.Serializer[Any]):
    id = serializers.IntegerField()
    name = serializers.CharField()
    reason = serializers.CharField()


def _load_vault_photo_item(user: User, item_id: int) -> tuple[VaultItem, Path]:
    item = (
        VaultItem.objects.owned_by(user)
        .filter(pk=item_id, trashed_at__isnull=True)
        .select_related("photo")
        .first()
    )
    if item is None:
        raise NotFound("item not found")
    if item.media_type != VaultItem.PHOTO:
        raise ValidationError(
            {"detail": "Watermark removal is only supported for images, not videos."}
        )
    src_path = storage.item_file_path(item)
    if not src_path.is_file():
        raise NotFound("file not found")
    return item, src_path


def _unlink_impl() -> Any:
    facade_os = _facade_attr("os", os)
    return facade_os.unlink


def _photo_owned_by_impl() -> Any:
    facade_photo = _facade_attr("Photo", Photo)
    return facade_photo.objects.owned_by


def _watermark_impl() -> Any:
    return _facade_attr("watermark", watermark)


__all__ = [
    "VAULT_TOKEN",
    "MAX_UPLOAD_BYTES",
    "token_of",
    "require_media",
    "album_of",
    "item_of",
    "album_payload",
    "_require_private_sandbox",
    "VaultSandboxAPIView",
    "_filter_and_sort_vault_items",
    "item_payload",
    "_render_item_payload",
    "_status_payload",
    "_resolve_target_folder",
    "_store_upload",
    "_VaultItemFailureSerializer",
    "_load_vault_photo_item",
    "_unlink_impl",
    "_photo_owned_by_impl",
    "_watermark_impl",
    "importing",
    "lifecycle",
    "media",
    "sandbox_tools",
    "storage",
    "unlock",
    "vault_thumbnails",
    "watermark",
]
