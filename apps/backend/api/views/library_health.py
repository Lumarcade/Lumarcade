"""``GET /api/library-health/`` (1.6.0.64): the numbers the Library page acts on.

One answer, one query per question, so the page can say "2 910 files have no capture
time", "51 groups look duplicated", "137 items sit in the trash" and link each to the
page that fixes it. The counts are the acceptance test for every version in the
2026-12-01 plan: they must move, or nothing happened.
"""

from __future__ import annotations

from django.db.models import Count, Prefetch, Q, QuerySet, Sum
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.models import Duplicate, Person, Photo
from api.serializers.library_health import LibraryHealthResponse


def freed_by_duplicates(groups: QuerySet[Duplicate]) -> int:
    """The bytes the pending groups hold beyond one photo each (1.6.0.69).

    Every group keeps its first photo as the keeper; the other photos' main files are
    what deleting the duplicates would free. Groups whose photos have no file count as
    zero rather than failing the whole answer.
    """
    prefetched = groups.prefetch_related(
        Prefetch(
            "photos",
            queryset=Photo.objects.select_related("main_file").only(
                "pk", "main_file__size"
            ),
        )
    )
    total = 0
    for group in prefetched:
        photos = list(group.photos.all())
        if len(photos) < 2:
            continue
        total += sum(
            photo.main_file.size
            for photo in photos[1:]
            if photo.main_file is not None and photo.main_file.size is not None
        )
    return int(total)


class LibraryHealthView(APIView):
    """How much of the library is still waiting for someone to act on it."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=LibraryHealthResponse)
    def get(self, request: Request, format: str | None = None) -> Response:
        user = request_user(request)
        owned = Photo.objects.owned_by(user)
        live = owned.filter(removed=False).exclude(in_trashcan=True)
        counts = live.aggregate(
            photos=Count("pk"),
            videos=Count("pk", filter=Q(video=True)),
            undated=Count("pk", filter=Q(exif_timestamp__isnull=True)),
            unlocated=Count("pk", filter=Q(exif_gps_lat__isnull=True)),
            without_thumbnail=Count(
                "pk", filter=Q(thumbnail__aspect_ratio__isnull=True)
            ),
        )
        pending = Duplicate.objects.owned_by(user).filter(
            review_status=Duplicate.ReviewStatus.PENDING
        )
        unnamed = (
            Person.objects.owned_by(user)
            .filter(name__startswith="Unknown")
            .exclude(name="Unknown person")
            .count()
        )
        trash_stats = owned.filter(in_trashcan=True).aggregate(
            trash=Count("pk"),
            trash_bytes=Sum("main_file__size"),
        )
        payload = {
            "photos": counts["photos"] or 0,
            "videos": counts["videos"] or 0,
            "undated": counts["undated"] or 0,
            "unlocated": counts["unlocated"] or 0,
            "without_thumbnail": counts["without_thumbnail"] or 0,
            "duplicates": pending.count(),
            "trash": trash_stats["trash"] or 0,
            "unnamed_people": unnamed,
            "duplicate_bytes": freed_by_duplicates(pending),
            "trash_bytes": int(trash_stats["trash_bytes"] or 0),
        }
        return Response(payload)
