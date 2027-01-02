"""Private-space album listing, creation, item listing/upload, and deletion views."""

from __future__ import annotations

from django.db.models import Count
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.pagination import PAGE_PARAMETERS, PaginatedViewMixin
from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.serializers.vault import (
    VaultAlbumPageResponse,
    VaultAlbumRequest,
    VaultAlbumResponse,
    VaultItemPageResponse,
    VaultItemResponse,
    VaultUploadResponse,
)
from api.vault import lifecycle, storage, unlock
from api.vault.models import VaultAlbum, VaultItem
from api.views.vault_views.common import (
    VAULT_TOKEN,
    _filter_and_sort_vault_items,
    _render_item_payload,
    _store_upload,
    album_of,
    album_payload,
    token_of,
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


class VaultAlbumItemsView(PaginatedViewMixin, APIView):
    permission_classes = (IsAuthenticated,)
    parser_classes = (MultiPartParser, FormParser)

    @extend_schema(
        parameters=[VAULT_TOKEN, *PAGE_PARAMETERS], responses=VaultItemPageResponse
    )
    def get(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        space = unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        items = _filter_and_sort_vault_items(
            VaultItem.objects.owned_by(user).filter(
                album=album, trashed_at__isnull=True
            ),
            request,
            trashed=False,
        )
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
            name="VaultUploadRequest",
            fields={"file": serializers.FileField()},
        ),
        responses={201: VaultUploadResponse},
    )
    def post(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        space = unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        item = _store_upload(user, album, request)
        return Response(
            {"item": _render_item_payload(item, grant_hash=space.grant_hash)},
            status=status.HTTP_201_CREATED,
        )


class VaultAlbumDeleteView(APIView):
    """Delete an album and everything in it (confirmed by the client)."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(parameters=[VAULT_TOKEN], responses={204: None})
    def delete(self, request: Request, album_id: int) -> Response:
        user = request_user(request)
        unlock.require_unlocked(user, token_of(request))
        album = album_of(user, album_id)
        lifecycle.delete_album(user, album)
        return Response(status=status.HTTP_204_NO_CONTENT)


__all__ = [
    "VaultAlbumView",
    "VaultAlbumItemsView",
    "VaultAlbumDeleteView",
]
