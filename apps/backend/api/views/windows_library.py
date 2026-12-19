"""Owner-scoped Windows library utilities."""
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.metadata.photo_datetime import video_file_modified_time
from api.models import Photo
from api.models.scopes import private_door_open
from api.serializers.windows import OcrDrawerPage, VideoDateResult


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
        for photo in candidates.select_related("main_file").iterator():
            date = video_file_modified_time(photo)
            if date is None:
                result["skipped"] += 1
                continue
            result["available"] += 1
            if write:
                updated = candidates.filter(pk=photo.pk).update(
                    exif_timestamp=date.local_time,
                    exif_timestamp_offset=date.utc_offset,
                    exif_timestamp_source=None,
                )
                result["updated"] += updated
                result["skipped"] += 1 - updated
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
        photos = library_photos(request).filter(ocr__text__regex=r"\S")
        kind = request.query_params.get("kind")
        if kind == "screenshots":
            photos = photos.filter(is_screenshot=True)
        elif kind == "documents":
            photos = photos.filter(is_document=True)
        term = request.query_params.get("q", "").strip()[:200]
        if term:
            photos = photos.filter(ocr__text__icontains=term)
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
