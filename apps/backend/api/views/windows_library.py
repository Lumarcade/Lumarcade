"""Owner-scoped Windows library utilities."""
import random

from django.db import transaction
from django.db.models import F, Q
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.metadata.photo_datetime import video_file_modified_time
from api.models import Photo
from api.models.album_user import AlbumUser
from api.models.duplicate import Duplicate
from api.models.scopes import private_door_open
from api.search.similarity import photo_embedding, search_ranked_embedding
from api.serializers.windows import BlindBoxResponse, CleanupPage, OcrDrawerPage, SimilarPage, VideoDateResult


def library_photos(request):
    photos = Photo.objects.owned_by(request_user(request)).filter(
        out_of_library=False, removed=False, in_trashcan=False, hidden=False
    )
    return photos.none() if private_door_open() else photos


class VideoDateRepairView(APIView):
    permission_classes = (IsAuthenticated,)

    def repair(self, request, write):
        candidates = library_photos(request).filter(video=True, exif_timestamp__isnull=True)
        result = {"available": 0, "updated": 0, "skipped": 0}
        pending = []

        def flush():
            if not pending:
                return
            with transaction.atomic():
                for pk, date in pending:
                    updated = candidates.filter(pk=pk).update(
                        exif_timestamp=date.local_time,
                        exif_timestamp_offset=date.utc_offset,
                        exif_timestamp_source=None,
                    )
                    result["updated"] += updated
                    result["skipped"] += 1 - updated
            pending.clear()

        for photo in candidates.select_related("main_file").iterator():
            date = video_file_modified_time(photo)
            if date is None:
                result["skipped"] += 1
                continue
            result["available"] += 1
            if write:
                pending.append((photo.pk, date))
                if len(pending) >= 500:
                    flush()
        flush()
        return Response(result)

    @extend_schema(responses=VideoDateResult)
    def get(self, request):
        return self.repair(request, False)

    @extend_schema(request=None, responses=VideoDateResult)
    def post(self, request):
        return self.repair(request, True)


class OcrDrawerView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=OcrDrawerPage)
    def get(self, request):
        photos = library_photos(request)
        kind = request.query_params.get("kind")
        if kind == "screenshots":
            photos = photos.filter(is_screenshot=True)
        elif kind == "documents":
            photos = photos.filter(is_document=True)
        term = request.query_params.get("q", "").strip()[:200]
        if term:
            photos = photos.filter(ocr__text__icontains=term)
        else:
            photos = (
                photos.exclude(ocr__text__isnull=True)
                .exclude(ocr__text="")
                .filter(ocr__text__regex=r"\S")
            )
        try:
            page = max(1, int(request.query_params.get("page", "1")))
        except ValueError:
            page = 1
        size = 48
        rows = photos.order_by("-exif_timestamp", "pk").values_list("image_hash", "ocr__text")
        items = []
        for image_hash, content in rows[(page - 1) * size:page * size + 1]:
            text = " ".join(content.split())
            match = text.lower().find(term.lower()) if term else 0
            start = max(0, match - 40)
            items.append({"image_hash": image_hash, "snippet": text[start:start + 180]})
        return Response({"items": items[:size], "has_more": len(items) > size})


class SimilarWindowsView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=SimilarPage)
    def get(self, request, image_hash):
        photos = library_photos(request)
        reference = get_object_or_404(photos, image_hash=image_hash)
        embedding = photo_embedding(reference)
        if embedding is None:
            return Response({"status": "no_vector", "items": []})
        ranked = search_ranked_embedding(request_user(request).id, embedding, 240, 0.2)
        eligible = dict(
            photos.exclude(pk=reference.pk)
            .filter(image_hash__in=[key for key, _ in ranked])
            .values_list("image_hash", "exif_timestamp")
        )
        items = [
            {"image_hash": key, "date": eligible[key], "score": score}
            for key, score in ranked
            if key in eligible
        ][:36]
        return Response({"status": "ok" if items else "empty", "items": items})


class CleanupWindowsView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=CleanupPage)
    def get(self, request):
        photos = library_photos(request)
        pool = request.query_params.get("pool", "recent")
        if pool == "duplicates":
            photos = photos.filter(
            duplicates__owner=request_user(request),
            duplicates__review_status=Duplicate.ReviewStatus.PENDING,
        ).distinct()
        elif pool == "unrated":
            photos = photos.filter(rating__lt=request_user(request).favorite_min_rating)
        rows = photos.order_by("-added_on", "pk").values("image_hash", "video")[:100]
        return Response({"items": list(rows)})


def _parse_excluded_hashes(request) -> list[str]:
    raw_values = request.query_params.getlist("exclude")
    excluded: list[str] = []
    for raw in raw_values:
        for part in raw.split(","):
            token = part.strip()
            if token and len(excluded) < 500:
                excluded.append(token)
    return excluded


class BlindBoxWindowsView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=BlindBoxResponse)
    def get(self, request):
        photos = library_photos(request)
        excluded = _parse_excluded_hashes(request)
        if excluded:
            photos = photos.exclude(image_hash__in=excluded)
        remaining = photos.count()
        if remaining == 0:
            return Response({"item": None, "remaining": 0})

        user = request_user(request)
        fav_min = user.favorite_min_rating
        in_album = AlbumUser.objects.filter(owner=user).values("photos__pk")
        tiers = (
            photos.filter(rating__lt=fav_min).exclude(pk__in=in_album),
            photos.filter(Q(rating__lt=fav_min) | ~Q(pk__in=in_album)),
            photos,
        )
        candidates: list[dict] = []
        for tier in tiers:
            rows = list(
                tier.annotate(
                    taken=Coalesce("exif_timestamp", "timestamp", "file_modified")
                )
                .order_by(F("taken").asc(nulls_last=True), "pk")
                .values("pk", "image_hash", "video", "taken", "town", "rating")[:40]
            )
            if rows:
                candidates = rows
                break

        if not candidates:
            return Response({"item": None, "remaining": 0})

        chosen = random.choice(candidates)
        return Response(
            {
                "item": {
                    "id": str(chosen["pk"]),
                    "image_hash": chosen["image_hash"],
                    "video": bool(chosen["video"]),
                    "taken": chosen["taken"],
                    "place": chosen["town"] or "",
                    "favorite": (chosen["rating"] or 0) >= fav_min,
                },
                "remaining": remaining,
            }
        )
