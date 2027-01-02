"""Private-space item listing, media serving, import, roam, trash, restore, and purge views."""

from __future__ import annotations

from django.http import FileResponse, HttpResponseBase
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.pagination import PAGE_PARAMETERS, PaginatedViewMixin
from api.drf.params import parse_body, parse_query
from api.drf.request_user import request_user
from api.photos.selection import selected_photos
from api.serializers.photos import PhotoSelectionRequest
from api.serializers.vault import (
    VaultItemIdsRequest,
    VaultItemNameListResponse,
    VaultItemNameResponse,
    VaultItemPageResponse,
    VaultItemResponse,
    VaultMediaQuery,
    VaultRoamQuery,
    VaultThumbStatusResponse,
    VaultTrashRequest,
    VaultUploadResponse,
)
from api.vault import access_policy, importing, lifecycle, media, sandbox_tools, storage, unlock
from api.vault import thumbnails as vault_thumbnails
from api.vault.models import VaultItem
from api.views.vault_views.common import (
    VAULT_TOKEN,
    _filter_and_sort_vault_items,
    _photo_owned_by_impl,
    _render_item_payload,
    _store_upload,
    _unlink_impl,
    _VaultItemFailureSerializer,
    album_of,
    item_of,
    require_media,
    token_of,
)


class VaultRoamView(APIView):
    """A random handful of the private space, to browse without a goal."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[VAULT_TOKEN, VaultRoamQuery],
        responses=VaultItemResponse(many=True),
    )
    def get(self, request: Request) -> Response:
        user = request_user(request)
        space = unlock.require_unlocked(user, token_of(request))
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
        chosen = list(items.order_by("?").values_list("pk", flat=True)[: query["count"]])
        if not chosen:
            return Response([])
        by_pk = {
            item.pk: item
            for item in VaultItem.objects.owned_by(user)
            .filter(pk__in=chosen, trashed_at__isnull=True)
            .select_related("photo")
        }
        drawn = [by_pk[pk] for pk in chosen if pk in by_pk]
        thumb_names = storage.existing_thumb_names(user.pk)
        return Response(
            VaultItemResponse(
                [
                    _render_item_payload(item, thumb_names, grant_hash=space.grant_hash)
                    for item in drawn
                ],
                many=True,
            ).data
        )


class VaultItemFileView(APIView):
    """The item's own bytes, at a signed address or with the grant header."""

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
    """The item's still: what the album grid draws, a few kilobytes per tile."""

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
        response["Cache-Control"] = "no-store, private"
        response["Pragma"] = "no-cache"
        return response


class VaultImportRequest(PhotoSelectionRequest):
    """Which photos go into the private space, optionally into one album."""

    album_id = serializers.IntegerField(required=False, allow_null=True)


class VaultImportResponse(serializers.Serializer[None]):
    """How many photos came in, and which were skipped (no file, or already there)."""

    imported = serializers.IntegerField()
    skipped = serializers.ListField(child=serializers.CharField())
    queued_thumbs = serializers.IntegerField(default=0)


class VaultThumbStatusView(APIView):
    """Lightweight pending thumbnail count for the unlocked private space only."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses=VaultThumbStatusResponse)
    def get(self, request: Request) -> Response:
        access_policy.require_private_sandbox_door(
            request, block_port_8000_when_unconfigured=False
        )
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        response = Response({"pending": vault_thumbnails.pending_count(user.pk)})
        response["Cache-Control"] = "no-store, private"
        return response


class VaultImportView(APIView):
    """Move library photos into a private-space album, by reference."""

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
    """Every item of the space, across albums: the "All" view, plus direct upload."""

    permission_classes = (IsAuthenticated,)
    parser_classes = (MultiPartParser, FormParser)

    @extend_schema(
        parameters=[VAULT_TOKEN, *PAGE_PARAMETERS], responses=VaultItemPageResponse
    )
    def get(self, request: Request) -> Response:
        user = request_user(request)
        space = unlock.require_unlocked(user, token_of(request))
        trashed = str(request.query_params.get("trashed", "")).lower() in (
            "1",
            "true",
            "yes",
        )
        if trashed:
            base_qs = VaultItem.objects.owned_by(user).filter(trashed_at__isnull=False)
        else:
            base_qs = VaultItem.objects.owned_by(user).filter(trashed_at__isnull=True)
        items = _filter_and_sort_vault_items(base_qs, request, trashed=trashed)
        page = self.paginate_queryset(items)
        thumb_names = storage.existing_thumb_names(user.pk)
        serialized = VaultItemResponse(
            [
                _render_item_payload(item, thumb_names, grant_hash=space.grant_hash)
                for item in page
            ],
            many=True,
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
        space = unlock.require_unlocked(user, token_of(request))
        item = _store_upload(user, None, request)
        return Response(
            {"item": _render_item_payload(item, grant_hash=space.grant_hash)},
            status=status.HTTP_201_CREATED,
        )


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
        updated = lifecycle.trash_items(
            user, data["item_ids"], trashed=bool(data["trashed"])
        )
        return Response({"updated": updated})


class VaultItemsMoveOutView(APIView):
    """Move vault items back into the main library."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultItemIdsRequest,
        responses=inline_serializer(
            name="VaultMoveOutResponse",
            fields={
                "moved": serializers.IntegerField(),
                "failed": _VaultItemFailureSerializer(many=True),
                "failed_count": serializers.IntegerField(),
            },
        ),
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultItemIdsRequest)
        result = lifecycle.move_out_items(
            user,
            data["item_ids"],
            photo_owned_by=_photo_owned_by_impl(),
        )
        return Response(result)


class VaultItemsPurgeView(APIView):
    """Permanently delete trashed vault items and their underlying files."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        request=VaultItemIdsRequest,
        responses=inline_serializer(
            name="VaultPurgeResponse",
            fields={
                "purged": serializers.IntegerField(),
                "failed": _VaultItemFailureSerializer(many=True),
                "failed_count": serializers.IntegerField(),
            },
        ),
    )
    def post(self, request: Request) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        data = parse_body(request, VaultItemIdsRequest)
        result = lifecycle.purge_items(
            user,
            data["item_ids"],
            unlink_fn=_unlink_impl(),
        )
        return Response(result)


class VaultItemDeleteView(APIView):
    """Delete one item: its row, its file and its thumbnail."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses={204: None})
    def delete(self, request: Request, item_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        item = item_of(user, item_id)
        lifecycle.delete_item(user, item)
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
        space = unlock.require_unlocked(user, token_of(request))
        item = (
            VaultItem.objects.owned_by(user)
            .filter(pk=item_id, trashed_at__isnull=True)
            .select_related("photo")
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
            "file_url": media.media_url(item, media.FILE, grant_hash=space.grant_hash),
            "duration_seconds": sandbox_tools._item_duration_seconds(item),
        }
        response = Response(VaultItemResponse(payload).data)
        response["Cache-Control"] = "no-store, private"
        return response


__all__ = [
    "VaultRoamView",
    "VaultItemFileView",
    "VaultItemThumbView",
    "VaultImportRequest",
    "VaultImportResponse",
    "VaultThumbStatusView",
    "VaultImportView",
    "VaultItemsView",
    "VaultItemsTrashView",
    "VaultItemsMoveOutView",
    "VaultItemsPurgeView",
    "VaultItemDeleteView",
    "VaultItemNamesView",
    "VaultItemPullView",
]
