"""The library in one flat order: the photos the timeline shows, ordered by
file size, video length or time (1.6.0.25).

The date-grouped lists (``/api/days/``) order by day, so nothing in the API
answers "my biggest videos first" over the whole library, and a client that
sorts one page of a day sorts nothing. This view is one flat list instead: the
same photos and the same filters as the timeline, because it reads the photo set
through ``api.timeline.photos.own_view`` rather than repeating its conditions,
page by page, with the fields a grid tile draws.

The main timeline's sort reads it: sorting by size, length or time switches the
library page from its days to a flat grid (the Largest files page #1.6.0.5
replaced, 1.6.0.25). It lists the requester's own photos only; another user's
shared library and the private space are not part of it (a vault item is not a
``Photo`` at all).
"""

from __future__ import annotations

from typing import Any

from django.db.models import F, FloatField, Value
from django.db.models.functions import Cast, Coalesce, NullIf
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.albums.timeline_filter import MEDIA_CHOICES, PICK_FILTERS
from api.models.photo_labels import ColorLabel
from api.drf.pagination import PAGE_PARAMETERS, PaginatedViewMixin
from api.drf.params import QueryFlagField, parse_query
from api.drf.request_user import request_user
from api.models import User
from api.models.photo import Photo
from api.serializers.simple import has_animated_preview, has_video_poster
from api.timeline.photos import own_view
from api.video import color

#: What a flat list can be ordered by. ``exif_timestamp`` orders by the time the
#: row shows (``time``): the capture time, else the file's modification time,
#: else when it was imported.
ORDER_BY_CHOICES = ("size", "video_length", "exif_timestamp")

_TRUE_WORDS = frozenset({"true", "1", "yes", "on"})


class OrderedLibraryQuery(serializers.Serializer[Any]):
    """What the list is ordered by and narrowed to; paging is the paginator's.

    The filters are the timeline's, with the same meanings, so the sorted view
    shows what the day view shows: ``media`` is ``all``, ``photos`` (no videos)
    or ``videos``; the two ``hide_*`` flags leave that category out;
    ``favorite`` keeps only favorites. Archived, hidden and trashed photos are
    never here, as they are never in the timeline.
    """

    order_by = serializers.ChoiceField(
        choices=ORDER_BY_CHOICES,
        required=False,
        default="size",
        help_text="What the list is ordered by: file size, video length, or "
        "the time it was taken (else the file's modification time, else when "
        "it was imported).",
    )
    desc = QueryFlagField(
        false_values={"false", "0", "no", "off"},
        help_text="Largest, longest or newest first; on unless spelled off.",
    )
    media = serializers.ChoiceField(
        choices=MEDIA_CHOICES,
        required=False,
        default="all",
        help_text="all, photos (no videos) or videos.",
    )
    hide_screenshots = QueryFlagField(
        true_values=_TRUE_WORDS,
        help_text="Leave screenshots out.",
    )
    hide_documents = QueryFlagField(
        true_values=_TRUE_WORDS,
        help_text="Leave documents out.",
    )
    min_video_seconds = serializers.IntegerField(required=False, min_value=1)
    min_height = serializers.IntegerField(required=False, min_value=1)
    color_label = serializers.ChoiceField(choices=ColorLabel.choices, required=False)
    pick = serializers.ChoiceField(choices=tuple(PICK_FILTERS), required=False)
    favorite = QueryFlagField(
        true_values=_TRUE_WORDS,
        help_text="Only favorites (at or above the user's favorite rating).",
    )


class OrderedPhotoSerializer(serializers.Serializer[Any]):
    """One tile of the flat list: what a day's photo summary gives a grid, plus
    the size it is ordered by and the time it shows."""

    id = serializers.UUIDField()
    image_hash = serializers.CharField()
    size = serializers.IntegerField(
        allow_null=True, help_text="The main file's size in bytes, if measured"
    )
    video = serializers.BooleanField()
    video_length = serializers.FloatField(allow_null=True)
    type = serializers.CharField(help_text="image or video, the tile's media kind")
    aspect_ratio = serializers.FloatField(
        allow_null=True,
        help_text="Width over height, from the thumbnail: the tile's shape",
    )
    is_hdr = serializers.BooleanField(help_text="A video in HDR")
    animated_preview = serializers.BooleanField(
        help_text="A video whose grid square is a clip, not a still frame"
    )
    video_poster = serializers.BooleanField(
        help_text="A video with a still poster beside its clip"
    )
    # The time the list shows and orders by (the capture time, else the file's
    # own modification time, else when it was imported) and which of the three
    # it is, so a fallback does not pass for a capture date (1.6.0.24).
    time = serializers.DateTimeField(allow_null=True)
    time_source = serializers.CharField()


class OrderedPhotoPageSerializer(serializers.Serializer[Any]):
    count = serializers.IntegerField()
    next = serializers.CharField(allow_null=True)
    previous = serializers.CharField(allow_null=True)
    results = OrderedPhotoSerializer(many=True)
    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    num_pages = serializers.IntegerField()


def _effective_time(photo: Photo) -> tuple[object, str]:
    """When it was taken, else when the file changed, else when it came in."""
    if photo.exif_timestamp is not None:
        return photo.exif_timestamp, "exif"
    if photo.file_modified is not None:
        return photo.file_modified, "modified"
    return photo.added_on, "added"


def _timeline_params(params: dict[str, Any]) -> dict[str, Any]:
    """The timeline view's params for this list's filter.

    ``own_view`` reads the same conditions as ``/api/days/`` (visible, not
    trashed, not archived, one tile per stack, the media filters), so the flat
    list holds exactly the photos the day view holds: a select-all over either
    one reaches the same set.
    """
    return {
        "hidden": False,
        "in_trashcan": False,
        "show_all_stack_photos": False,
        "folder": "",
        "person": None,
        "libraries": False,
        "order": User.PhotoOrder.NEWEST,
        "public": False,
        "username": "",
        # The timeline leaves archived photos out (#545); so does its sort.
        "archived": False,
        "media": params["media"],
        "hide_screenshots": params["hide_screenshots"],
        "hide_documents": params["hide_documents"],
        "favorite": params["favorite"],
        **{key: params[key] for key in ("min_video_seconds", "min_height", "color_label", "pick") if key in params},
    }


def _row(photo: Photo, size: int) -> dict[str, object]:
    time, time_source = _effective_time(photo)
    return {
        "id": photo.pk,
        "image_hash": photo.image_hash,
        "size": size,
        "video": bool(photo.video),
        "video_length": float(photo.video_length) if photo.video_length else None,
        "type": "video" if photo.video else "image",
        "aspect_ratio": photo.thumbnail.aspect_ratio,
        "is_hdr": bool(
            photo.video and photo.video_color_transfer in color.HDR_TRANSFERS
        ),
        "animated_preview": has_animated_preview(photo),
        "video_poster": has_video_poster(photo),
        "time": time,
        "time_source": time_source,
    }


class LibraryOrderView(PaginatedViewMixin, APIView):
    """The requester's timeline, in one flat order: by size, length or time."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[OrderedLibraryQuery, *PAGE_PARAMETERS],
        responses=OrderedPhotoPageSerializer,
    )
    def get(self, request: Request, format: str | None = None) -> Response:
        user = request_user(request)
        params = parse_query(request, OrderedLibraryQuery)
        photos = own_view(user, _timeline_params(params)).photos
        photos = (
            photos.select_related("main_file", "thumbnail")
            .annotate(size_bytes=F("main_file__size"))
            # One time to order by, whichever source it comes from: a video
            # without an EXIF date sorts by its file's modification time
            # instead of dropping to the end (1.6.0.24).
            .annotate(time_by=Coalesce("exif_timestamp", "file_modified", "added_on"))
        )
        order_by = params["order_by"]
        if order_by == "size":
            key = "size_bytes"
        elif order_by == "video_length":
            photos = photos.annotate(duration_seconds=Cast(NullIf("video_length", Value("")), FloatField()))
            key = "duration_seconds"
        else:
            key = "time_by"
        descending = bool(params["desc"])
        # Rows without a value go last either way, so a photo with no date does
        # not head a "newest first" list.
        ordering = (
            F(key).desc(nulls_last=True) if descending else F(key).asc(nulls_last=True)
        )
        photos = photos.order_by(ordering, "-added_on", "pk").distinct()

        page = self.paginate_queryset(photos)
        rows = [
            _row(photo, int(getattr(photo, "size_bytes", 0) or 0)) for photo in page
        ]
        return self.get_paginated_response(OrderedPhotoSerializer(rows, many=True).data)
