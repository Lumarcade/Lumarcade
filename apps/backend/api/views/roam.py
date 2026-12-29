"""``GET /api/photos/roam/`` (1.6.0.77): a handful at random, to browse without a goal.

The library is 3,234 items nobody will scroll to the end of. Roam answers five at random,
skipping what the page just showed, so "next batch" keeps moving instead of repeating.
"""

from __future__ import annotations


from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_query
from api.drf.request_user import request_user
from api.models import Photo
from api.serializers.photos import (
    PhotoRoamQuery,
    PhotoSummarySerializer,
    with_photo_summary_relations,
)

ROAM_DEFAULT = 5


class PhotoRoamView(APIView):
    """A few photos at random from the caller's library.

    ``exclude`` carries the ids the page already showed, so the next batch is new ones.
    ``videos_only`` keeps it to what this library mostly holds.
    """

    permission_classes = (IsAuthenticated,)

    @extend_schema(
        parameters=[
            OpenApiParameter(
                "count",
                OpenApiTypes.INT,
                description=f"How many to draw (default {ROAM_DEFAULT})",
            ),
            OpenApiParameter(
                "orientation",
                OpenApiTypes.STR,
                description="Filter by orientation: all (default), portrait, or landscape",
            ),
        ],
        responses=PhotoSummarySerializer(many=True),
    )
    def get(self, request: Request, format: str | None = None) -> Response:
        query = parse_query(request, PhotoRoamQuery)
        user = request_user(request)
        photos = Photo.visible.visible_to(user)
        if query["videos_only"]:
            photos = photos.filter(video=True)
        if query["orientation"] == "portrait":
            photos = photos.filter(thumbnail__aspect_ratio__lt=1)
        elif query["orientation"] == "landscape":
            photos = photos.filter(thumbnail__aspect_ratio__gte=1)
        if query["exclude"]:
            photos = photos.exclude(pk__in=query["exclude"])
        count = query["count"] or ROAM_DEFAULT
        # Randomize only the filtered key projection. Hydrate at most one batch.
        if query["cover_safe"]:
            preferred = photos.filter(video=False, thumbnail__aspect_ratio__gte=0.9)
            chosen = list(preferred.order_by("?").values_list("pk", flat=True)[:count])
            if len(chosen) < count:
                chosen.extend(
                    photos.exclude(pk__in=chosen)
                    .order_by("?")
                    .values_list("pk", flat=True)[: count - len(chosen)]
                )
        else:
            chosen = list(photos.order_by("?").values_list("pk", flat=True)[:count])
        if not chosen:
            return Response([])
        by_pk = {
            photo.pk: photo
            for photo in with_photo_summary_relations(
                Photo.visible.visible_to(user).filter(pk__in=chosen)
            )
        }
        drawn = [by_pk[pk] for pk in chosen if pk in by_pk]
        return Response(PhotoSummarySerializer(drawn, many=True).data)
