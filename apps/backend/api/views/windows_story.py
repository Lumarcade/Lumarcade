from collections import Counter
from itertools import groupby
from pathlib import PureWindowsPath

from django.db.models import F
from django.db.models.functions import Coalesce
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.models.album_user import AlbumUser
from api.photos.selection import build_photo_queryset
from api.serializers.windows import StoryDraft, StoryRequest
from api.views.windows_library import library_photos

LIMIT = 60


def describe(row):
    captions = row["caption_instance__captions_json"]
    captions = captions if isinstance(captions, dict) else {}
    values = [
        captions.get(k) for k in ("im2txt", "user_caption", "imported_description")
    ]
    values.append(row["metadata__title"])
    return next((v.strip() for v in values if isinstance(v, str) and v.strip()), "")


class WindowsStoryView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=StoryRequest, responses={200: StoryDraft})
    def post(self, request):
        params = parse_body(request, StoryRequest)
        photos = library_photos(request)
        user = request_user(request)
        mode = params["mode"]
        if mode == "hashes":
            hashes = params["image_hashes"]
            if len(hashes) > LIMIT:
                return Response(status=413)
            photos = photos.filter(
                image_hash__in=[
                    h for h in hashes if 0 < len(h) <= 256 and "\0" not in h
                ]
            )
        elif mode == "album":
            album = AlbumUser.objects.filter(owner=user, pk=params["album_id"])
            photos = photos.filter(pk__in=album.values("photos__pk"))
        else:
            matches = build_photo_queryset(user, params["query"])
            photos = photos.filter(pk__in=matches.values("pk")).exclude(
                image_hash__in=params["excluded_hashes"]
            )

        rows = list(
            photos.annotate(
                taken=Coalesce("exif_timestamp", "timestamp", "file_modified")
            )
            .order_by(F("taken").asc(nulls_last=True), "pk")
            .values(
                "taken",
                "image_hash",
                "town",
                "main_file__path",
                "caption_instance__captions_json",
                "metadata__title",
            )[: LIMIT + 1]
        )
        if len(rows) > LIMIT:
            return Response(status=413)
        days = []
        places = Counter()
        for date, group in groupby(
            rows, lambda r: r["taken"] and r["taken"].date().isoformat()
        ):
            items = []
            for row in group:
                place = (row["town"] or "").strip()
                if place:
                    places[place] += 1
                items.append(
                    {
                        "image_hash": row["image_hash"],
                        "filename": PureWindowsPath(row["main_file__path"] or "").name,
                        "time": row["taken"].strftime("%H:%M") if date else "",
                        "place": place,
                        "caption": describe(row),
                    }
                )
            days.append({"date": date, "items": items})
        dates = [day["date"] for day in days if day["date"]]
        span = " – ".join(dict.fromkeys(dates[:1] + dates[-1:]))
        locations = [name for name, _ in places.most_common()]
        out = StoryDraft(
            {
                "days": days,
                "total_days": len(dates),
                "places": locations,
                "title": " · ".join(filter(None, [span, *locations[:2]])),
            }
        )
        return Response(out.data)
