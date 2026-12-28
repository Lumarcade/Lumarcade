"""The private space's HTTP surface.

Every handler after the status and passphrase ones requires an unlock grant
(``X-Vault-Token``) whose owner, passphrase and expiry are checked on the
request itself; nothing here accepts a photo id, an album id of the ordinary
library, or a client-supplied path. The error for a locked space is the same
403 whether or not a passphrase exists, so the endpoint does not confirm one.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import Count
from django.http import FileResponse, HttpResponseBase
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.accounts.authentication import JWTCookieAuthentication
from api.accounts.cookies import clear_vault_grant_cookie, set_vault_grant_cookie
from api.accounts.throttling import VaultUnlockThrottle
from api.drf.pagination import PAGE_PARAMETERS, PaginatedViewMixin
from api.drf.params import parse_body, parse_query
from api.drf.request_user import request_user
from api.mime import JPEG_EXTENSION, VIDEO_EXTENSIONS, extension
from api.models.photo import Photo
from api.models.scopes import private_door_open
from api.models.user import User
from api.photos.paths import library_roots
from api.photos.selection import selected_photos
from api.serializers.photos import PhotoSelectionRequest
from api.serializers.vault import (
    VaultAlbumPageResponse,
    VaultAlbumRequest,
    VaultAlbumResponse,
    VaultGestureConfigRequest,
    VaultItemIdsRequest,
    VaultItemNameListResponse,
    VaultItemNameResponse,
    VaultItemPageResponse,
    VaultItemResponse,
    VaultMediaQuery,
    VaultRoamQuery,
    VaultSetPassphraseRequest,
    VaultStatusResponse,
    VaultThumbStatusResponse,
    VaultTrashRequest,
    VaultUnlockRequest,
    VaultUnlockResponse,
    VaultUploadResponse,
)
from api.vault import importing, media, storage, unlock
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


def token_of(request: Request) -> str | None:
    return request.headers.get("X-Vault-Token")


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
    # A signed address is the whole authorisation: the request itself may carry
    # no session at all, which is what an <img> or a <video> tag looks like
    # (1.6.0.30). The signature names the item and its owner, so the item is
    # looked up by its id alone and the owner is checked against the signature
    # here (an inline owner= filter would name the wrong owner: this owner comes
    # from the signature, not from the request).
    signed = media.verify(signature, kind)
    if signed is None or signed[0] != item_id:
        raise PermissionDenied(
            "This media link is not valid.", code="vault_bad_signature"
        )
    # A request that names another account may not use this item's address,
    # even with the signature: the address is the owner's, not a shared link.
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


def item_payload(
    item: VaultItem, thumb_names: set[str] | None = None
) -> dict[str, Any]:
    # The addresses the grid and the viewer use: signed, so an <img>/<video> can
    # load them without a header, and short-lived, so a copied URL is not a key.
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
        "thumb_url": media.media_url(item, media.THUMB) if has_thumb else None,
        "file_url": media.media_url(item, media.FILE),
    }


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


class VaultRoamView(APIView):
    """A random handful of the private space, to browse without a goal.

    ``exclude`` carries the ids the page already showed, so "a new batch" keeps
    moving; ``album_id`` narrows the draw to one album, and trashed items are
    never drawn.
    """

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[VAULT_TOKEN, VaultRoamQuery],
        responses=VaultItemResponse(many=True),
    )
    def get(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        query = parse_query(request, VaultRoamQuery)
        items = VaultItem.objects.owned_by(user).filter(trashed_at__isnull=True)
        album_id = query.get("album_id")
        if album_id is not None:
            album_of(user, album_id)
            items = items.filter(album_id=album_id)
        if query["videos_only"]:
            items = items.filter(media_type=VaultItem.VIDEO)
        if query["exclude"]:
            items = items.exclude(pk__in=query["exclude"])
        # Randomize only the filtered key projection. Hydrate at most one batch.
        chosen = list(items.order_by("?").values_list("pk", flat=True)[:query["count"]])
        if not chosen:
            return Response([])
        by_pk = {
            item.pk: item
            for item in VaultItem.objects.owned_by(user).filter(
                pk__in=chosen, trashed_at__isnull=True
            )
        }
        drawn = [by_pk[pk] for pk in chosen if pk in by_pk]
        thumb_names = storage.existing_thumb_names(user.pk)
        return Response(
            VaultItemResponse(
                [item_payload(item, thumb_names) for item in drawn], many=True
            ).data
        )


class VaultAlbumView(PaginatedViewMixin, APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[VAULT_TOKEN, *PAGE_PARAMETERS], responses=VaultAlbumPageResponse
    )
    def get(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        albums = list(VaultAlbum.objects.owned_by(user).all())
        counts = {
            row["album_id"]: row["total"]
            for row in VaultItem.objects.owned_by(user)
            .filter(album_id__isnull=False, trashed_at__isnull=True)
            .values("album_id")
            .annotate(total=Count("id"))
        }
        payloads = [album_payload(album, counts.get(album.pk, 0)) for album in albums]
        page = self.paginate_queryset(payloads)
        serialized = VaultAlbumResponse(page, many=True).data
        return self.get_paginated_response(serialized)

    @extend_schema(request=VaultAlbumRequest, responses={201: VaultAlbumResponse})
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultAlbumRequest)
        album = VaultAlbum.objects.create(owner=user, title=data["title"])
        return Response(album_payload(album, 0), status=status.HTTP_201_CREATED)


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
    name = os.path.basename(upload.name or "item")
    media_type = (
        VaultItem.VIDEO if extension(name) in VIDEO_EXTENSIONS else VaultItem.PHOTO
    )
    if target_folder is not None:
        try:
            dest_path, written, md5_hex = storage.write_to_folder_with_md5(
                target_folder, name[:255], upload.chunks()
            )
        except OSError as error:
            raise ValidationError({"file": "The file could not be stored."}) from error
        content_hash = f"{md5_hex}{user.id}"
        photo: Photo | None = None
        try:
            from api.directory_watcher.file_handlers import create_new_image

            photo = create_new_image(user, str(dest_path), hash_value=content_hash)
        except Exception:
            photo = None
        with transaction.atomic():
            if photo is not None:
                Photo.objects.filter(pk=photo.pk).update(
                    out_of_library=True,
                    out_of_library_at=timezone.now(),
                    hidden=True,
                    in_trashcan=False,
                    trashed_at=None,
                )
            item = VaultItem.objects.create(
                album=album,
                owner=user,
                name=dest_path.name[:255],
                media_type=media_type,
                size=written,
                photo=photo,
                source_path=str(dest_path),
            )
        vault_thumbnails.enqueue_for_item(
            item, str(dest_path), photo_id=photo.pk if photo is not None else None
        )
        return item

    item = VaultItem.objects.create(
        album=album,
        owner=user,
        name=name[:255],
        media_type=media_type,
        size=upload.size,
    )
    try:
        written, _md5_hex = storage.write_item_with_md5(
            user.pk, item.stored_name, upload.chunks()
        )
    except OSError as error:
        item.delete()
        raise ValidationError({"file": "The file could not be stored."}) from error
    item.size = written
    item.save(update_fields=["size"])
    vault_thumbnails.enqueue_for_item(
        item, str(storage.item_path(item.owner_id, item.stored_name))
    )
    return item


class VaultAlbumItemsView(PaginatedViewMixin, APIView):
    permission_classes = (IsAuthenticated,)
    parser_classes = (MultiPartParser, FormParser)

    @extend_schema(
        parameters=[VAULT_TOKEN, *PAGE_PARAMETERS], responses=VaultItemPageResponse
    )
    def get(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        items = (
            VaultItem.objects.owned_by(user)
            .filter(album=album, trashed_at__isnull=True)
            .order_by("-created_at", "-id")
        )
        page = self.paginate_queryset(items)
        thumb_names = storage.existing_thumb_names(user.pk)
        serialized = VaultItemResponse(
            [item_payload(item, thumb_names) for item in page], many=True
        ).data
        return self.get_paginated_response(serialized)

    @extend_schema(
        request=inline_serializer(
            name="VaultUploadRequest",
            fields={"file": serializers.FileField()},
        ),
        responses={201: VaultUploadResponse},
    )
    def post(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        item = _store_upload(user, album, request)
        return Response({"item": item_payload(item)}, status=status.HTTP_201_CREATED)


class VaultItemFileView(APIView):
    """The item's own bytes, at a signed address or with the grant header.

    ``<img>`` and ``<video>`` send no ``Authorization`` header, so a signed
    address has to be accepted from a request the authentication layer cannot
    identify; the signature names the item, its owner and its kind, and
    ``require_media`` refuses anything unsigned (1.6.0.30, found on a real
    browser: the view was ``IsAuthenticated`` and every still came back 401).
    The default authenticators stay, so a signed address fetched with a Bearer
    token or the session cookie still works, and so does the grant header.
    """

    permission_classes = (AllowAny,)

    @extend_schema(
        parameters=[VAULT_TOKEN, VaultMediaQuery],
        responses={(200, "application/octet-stream"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request, item_id: int) -> HttpResponseBase:
        _, item = require_media(request, item_id, media.FILE)
        try:
            handle = storage.item_open(item)
        except OSError as error:
            raise NotFound("file not found") from error
        from api.serving.http_range import file_size, ranged_response

        response = ranged_response(
            handle,
            file_size(handle),
            request.headers.get("Range"),
            "video/mp4" if item.media_type == VaultItem.VIDEO else "image/jpeg",
        )
        response["Cache-Control"] = "no-store"
        return response


class VaultItemThumbView(APIView):
    """The item's still: what the album grid draws, a few kilobytes per tile.

    AllowAny for the same reason as the file view: a signed address is what a
    grid of ``<img>`` tiles can present, and nothing unsigned passes
    ``require_media`` (1.6.0.30).
    """

    permission_classes = (AllowAny,)

    @extend_schema(
        parameters=[VAULT_TOKEN, VaultMediaQuery], responses={(200, "image/jpeg"): None}
    )
    def get(self, request: Request, item_id: int) -> HttpResponseBase:
        _, item = require_media(request, item_id, media.THUMB)
        path = storage.thumb_path(item.owner_id, item.stored_name)
        if not path.exists():
            raise NotFound("no thumbnail")
        response = FileResponse(open(path, "rb"), content_type="image/jpeg")
        # Signed, short-lived addresses: a browser may keep it for a few minutes.
        response["Cache-Control"] = "private, max-age=300"
        return response


class VaultImportRequest(PhotoSelectionRequest):
    """Which photos go into the private space, optionally into one album.

    Accepts either ``image_hashes`` or ``select_all`` with ``query`` / ``excluded_hashes``.
    """

    album_id = serializers.IntegerField(required=False, allow_null=True)


class VaultImportResponse(serializers.Serializer[None]):
    """How many photos came in, and which were skipped (no file, or already there), by image hash."""

    imported = serializers.IntegerField()
    skipped = serializers.ListField(child=serializers.CharField())
    queued_thumbs = serializers.IntegerField(default=0)


class VaultThumbStatusView(APIView):
    """Lightweight pending thumbnail count for the unlocked private space only."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultThumbStatusResponse)
    def get(self, request: Request) -> Response:
        if getattr(settings, "PRIVATE_DOOR_PORT", None) and not private_door_open():
            raise PermissionDenied(
                "The private album is locked.", code="vault_locked"
            )
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        response = Response({"pending": vault_thumbnails.pending_count(user.pk)})
        response["Cache-Control"] = "no-store, private"
        return response


class VaultImportView(APIView):
    """Move library photos into a private-space album, by reference (2026-12-04).

    Nothing is copied: each photo becomes an item that names its file and points back at the photo,
    and the photo leaves the library's lists. Only the owner's photos are taken, and only ones that
    still have a file on disk.
    """

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultImportRequest,
        responses={200: VaultImportResponse},
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultImportRequest)
        album_id = data.get("album_id")
        album = album_of(user, album_id) if album_id is not None else None
        photos = list(selected_photos(user, data).select_related("main_file"))
        result = importing.import_photos(user, album, photos)
        return Response(result)


class VaultItemsView(PaginatedViewMixin, APIView):
    """Every item of the space, across albums: the "All" view (1.6.0.27), plus direct upload."""

    permission_classes = (IsAuthenticated,)
    parser_classes = (MultiPartParser, FormParser)

    @extend_schema(
        parameters=[VAULT_TOKEN, *PAGE_PARAMETERS], responses=VaultItemPageResponse
    )
    def get(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        trashed = str(request.query_params.get("trashed", "")).lower() in (
            "1",
            "true",
            "yes",
        )
        if trashed:
            items = (
                VaultItem.objects.owned_by(user)
                .filter(trashed_at__isnull=False)
                .order_by("-trashed_at", "-id")
            )
        else:
            items = VaultItem.objects.owned_by(user).filter(trashed_at__isnull=True)
        page = self.paginate_queryset(items)
        thumb_names = storage.existing_thumb_names(user.pk)
        serialized = VaultItemResponse(
            [item_payload(item, thumb_names) for item in page], many=True
        ).data
        return self.get_paginated_response(serialized)

    @extend_schema(
        request=inline_serializer(
            name="VaultDirectUploadRequest",
            fields={"file": serializers.FileField()},
        ),
        responses={201: VaultUploadResponse},
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        item = _store_upload(user, None, request)
        return Response({"item": item_payload(item)}, status=status.HTTP_201_CREATED)


class VaultItemsTrashView(APIView):
    """Move vault items into or out of the private space's own trash."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultTrashRequest,
        responses=inline_serializer(
            name="VaultTrashResponse", fields={"updated": serializers.IntegerField()}
        ),
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultTrashRequest)
        updated = (
            VaultItem.objects.owned_by(user)
            .filter(pk__in=data["item_ids"])
            .update(trashed_at=timezone.now() if data["trashed"] else None)
        )
        return Response({"updated": updated})


class VaultItemsMoveOutView(APIView):
    """Move vault items back into the main library."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultItemIdsRequest,
        responses=inline_serializer(
            name="VaultMoveOutResponse", fields={"moved": serializers.IntegerField()}
        ),
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultItemIdsRequest)
        items = list(VaultItem.objects.owned_by(user).filter(pk__in=data["item_ids"]))
        moved = 0
        for item in items:
            if item.photo_id is not None:
                item.delete()
                moved += 1
            elif item.source_path and os.path.exists(item.source_path):
                try:
                    from api.directory_watcher.file_handlers import create_new_image

                    create_new_image(user, item.source_path)
                except Exception:
                    pass
                item.delete()
                moved += 1
            else:
                roots = library_roots(user)
                if not roots:
                    continue
                src = storage.item_path(item.owner_id, item.stored_name)
                if not src.exists():
                    continue
                dest_dir = Path(roots[0]) / "uploads"
                dest_dir.mkdir(parents=True, exist_ok=True)
                with open(src, "rb") as handle:
                    dest_path, _ = storage.write_to_folder(
                        dest_dir, item.name, iter(lambda: handle.read(1024 * 1024), b"")
                    )
                src.unlink(missing_ok=True)
                try:
                    from api.directory_watcher.file_handlers import create_new_image

                    create_new_image(user, str(dest_path))
                except Exception:
                    pass
                item.source_path = str(dest_path)
                item.save(update_fields=["source_path"])
                item.delete()
                moved += 1
        return Response({"moved": moved})


class VaultItemsPurgeView(APIView):
    """Permanently delete trashed vault items and their underlying files."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultItemIdsRequest,
        responses=inline_serializer(
            name="VaultPurgeResponse", fields={"purged": serializers.IntegerField()}
        ),
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultItemIdsRequest)
        items = list(
            VaultItem.objects.owned_by(user).filter(
                pk__in=data["item_ids"], trashed_at__isnull=False
            )
        )
        purged = 0
        for item in items:
            photo_id = item.photo_id
            source_path = item.source_path
            if photo_id is not None:
                item.photo = None
                item.save(update_fields=["photo"])
            item.delete()
            if photo_id is not None:
                Photo.objects.filter(pk=photo_id, owner=user).delete()
            if source_path and os.path.exists(source_path):
                try:
                    os.unlink(source_path)
                except OSError:
                    pass
            purged += 1
        return Response({"purged": purged})


class VaultItemDeleteView(APIView):
    """Delete one item: its row, its file and its thumbnail."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses={204: None})
    def delete(self, request: Request, item_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        item = item_of(user, item_id)
        storage.delete_item(item)
        item.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class VaultAlbumDeleteView(APIView):
    """Delete an album and everything in it (confirmed by the client)."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses={204: None})
    def delete(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        for item in VaultItem.objects.owned_by(user).filter(album=album):
            storage.delete_item(item)
        album.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class VaultItemNamesView(APIView):
    """Pure-text item name list & search without thumbnails or signed media URLs."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultItemNameListResponse)
    def get(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        items = VaultItem.objects.owned_by(user).filter(trashed_at__isnull=True)
        album_raw = request.query_params.get("album_id")
        if album_raw not in (None, ""):
            try:
                album_id = int(album_raw)
            except ValueError as exc:
                raise ValidationError({"album_id": "Must be an integer."}) from exc
            items = items.filter(album_id=album_id)
        query = (request.query_params.get("q") or "").strip()
        if query:
            items = items.filter(name__icontains=query)
        rows = [
            {
                "id": pk,
                "album_id": album_id,
                "name": name,
                "media_type": media_type,
                "size": size,
                "created_at": created_at,
                "has_library_photo": bool(photo_id or source_path),
            }
            for pk, album_id, name, media_type, size, created_at, photo_id, source_path in items.order_by(
                "-created_at", "-id"
            ).values_list(
                "pk",
                "album_id",
                "name",
                "media_type",
                "size",
                "created_at",
                "photo_id",
                "source_path",
            )
        ]
        serialized = VaultItemNameResponse(rows, many=True).data
        response = Response({"count": len(serialized), "results": serialized})
        response["Cache-Control"] = "no-store, private"
        return response


class VaultItemPullView(APIView):
    """Mint a single short-lived signed file URL on demand for one named vault item."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultItemResponse)
    def get(self, request: Request, item_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        item = (
            VaultItem.objects.owned_by(user)
            .filter(pk=item_id, trashed_at__isnull=True)
            .first()
        )
        if item is None:
            raise NotFound("item not found")
        payload = {
            "id": item.pk,
            "album_id": item.album_id,
            "name": item.name,
            "media_type": item.media_type,
            "size": item.size,
            "created_at": item.created_at,
            "trashed_at": item.trashed_at,
            "has_library_photo": bool(item.photo_id or item.source_path),
            "has_thumb": False,
            "thumb_url": None,
            "file_url": media.media_url(item, media.FILE),
        }
        response = Response(VaultItemResponse(payload).data)
        response["Cache-Control"] = "no-store, private"
        return response
