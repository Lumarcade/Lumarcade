from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.models.photo import Photo
from api.serializers.photo_cover import PhotoCoverRequest, PhotoCoverResponse
from api.thumbnails import render
from api.thumbnails.covers import cover_seconds_for, video_seconds


class PhotoCoverView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(request=PhotoCoverRequest, responses=PhotoCoverResponse)
    def put(self, request: Request, photo_id: uuid.UUID) -> Response:
        user = request_user(request)
        photo = Photo.objects.owned_by(user).filter(pk=photo_id).first()
        if photo is None or not photo.video:
            raise NotFound("video not found")
        data = parse_body(request, PhotoCoverRequest)
        duration = video_seconds(photo)
        if duration and data["seconds"] >= duration:
            raise ValidationError({"seconds": "the cover must be inside the video"})
        previous = photo.cover_seconds
        photo.cover_seconds = float(data["seconds"])
        photo.save(update_fields=["cover_seconds"])
        try:
            render.regenerate_thumbnails(photo.thumbnail)
        except Exception:
            # Staging preserves the existing files. Do not undo a later edit.
            Photo.objects.owned_by(user).filter(
                pk=photo.pk, cover_seconds=photo.cover_seconds
            ).update(cover_seconds=previous)
            raise
        return Response({"cover_seconds": cover_seconds_for(photo)})
