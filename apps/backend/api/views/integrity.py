"""What is wrong with a library, as the database already knows it (1.6.0.41).

A photo that never got a thumbnail, one whose file row or metadata row is gone,
a video never probed: each shows as a grey square or a card with no size, and
nothing in the UI says how many there are or which ones. This is the report
behind the Organizing page's "Integrity" tab.

It reads rows only. Checking that the files on disk still exist is a different
job (it stats every file), and is not part of this answer.
"""

from django.db.models import Count, Q
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.models import Photo
from api.serializers.integrity import IntegrityReportSerializer

# How many broken photos the report names before it stops listing them.
MAX_LISTED = 50


class IntegrityReportView(APIView):
    """``GET /api/integrity/``: counts of what is missing, and the first few photos."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=IntegrityReportSerializer)
    def get(self, request: Request) -> Response:
        user = request_user(request)
        photos = Photo.objects.owned_by(user).filter(
            removed=False, out_of_library=False
        )

        # The four ways a photo is incomplete, as OR-combined filters so the list
        # and the counts cannot drift apart.
        missing_file = Q(main_file__isnull=True)
        missing_thumbnail = Q(thumbnail__isnull=True) | Q(thumbnail__thumbnail_big="")
        missing_metadata = Q(metadata__isnull=True)
        unprobed_video = Q(video=True) & (
            Q(video_codec__isnull=True) | Q(video_codec="")
        )
        # Missing metadata is reported but not breakage: the photo still shows, it just
        # has no size or camera details. Items already in trash are excluded from broken.
        broken = ~Q(in_trashcan=True) & (
            missing_file | missing_thumbnail | unprobed_video
        )

        totals = photos.aggregate(
            total=Count("id"),
            videos=Count("id", filter=Q(video=True)),
            trashed=Count("id", filter=Q(in_trashcan=True)),
            hidden=Count("id", filter=Q(hidden=True)),
            no_file=Count("id", filter=missing_file),
            no_thumbnail=Count("id", filter=missing_thumbnail),
            no_metadata=Count("id", filter=missing_metadata),
            unprobed_videos=Count("id", filter=unprobed_video),
            broken=Count("id", filter=broken),
        )

        rows = (
            photos.filter(broken)
            .select_related("main_file", "thumbnail")
            .order_by("-timestamp", "id")[:MAX_LISTED]
        )
        entries = [
            {
                "image_hash": photo.image_hash,
                "path": photo.main_file.path if photo.main_file else None,
                "video": photo.video,
                "reasons": _reasons(photo),
            }
            for photo in rows
        ]

        return Response({**totals, "entries": entries, "listed_limit": MAX_LISTED})


def _reasons(photo: Photo) -> list[str]:
    """Why this photo is on the list: any of the four, in a fixed order."""
    reasons: list[str] = []
    if photo.main_file is None:
        reasons.append("missing_file")
    if not hasattr(photo, "thumbnail") or not photo.thumbnail.thumbnail_big:
        reasons.append("missing_thumbnail")
    if not hasattr(photo, "metadata"):
        reasons.append("missing_metadata")
    if photo.video and not photo.video_codec:
        reasons.append("unprobed_video")
    return reasons
