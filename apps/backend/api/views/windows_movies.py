"""Windows-only standalone movie library API endpoints (isolated from Photo and 8001)."""

from __future__ import annotations

import mimetypes
import os
from typing import Any

from django.db.models import Q
from django.http import FileResponse, HttpResponse, HttpResponseBase
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.params import parse_body
from api.drf.request_user import request_user
from api.models.movie_library import MovieItem, MovieLibraryConfig
from api.models.scopes import private_door_open
from api.movies.scanner import (
    ensure_generated_poster,
    is_private_movie_path,
    private_movie_paths,
    scan_movie_library,
    validate_movie_root_path,
)
from api.movies.subtitles import load_subtitle_as_vtt
from api.movies.tmdb import scrape_movie_library
from api.photos.paths import is_valid_path, resolves_inside
from api.serializers.windows import (
    MovieConfigPatchSerializer,
    MovieConfigSerializer,
    MovieItemSerializer,
    MovieListResponseSerializer,
    MovieProgressPatchSerializer,
    MovieScrapeRequestSerializer,
)
from api.serving.http_range import file_size, ranged_response


DEFAULT_MOVIE_PAGE_SIZE = 50
MAX_MOVIE_PAGE_SIZE = 200
MAX_MOVIE_PAGE = 10000


def _parse_int(raw: str | None, default: int, lo: int, hi: int) -> int:
    if raw is None or raw == "":
        return default
    try:
        return max(lo, min(hi, int(raw)))
    except ValueError:
        return default


def _door_blocked() -> Response | None:
    if private_door_open():
        return Response(
            {"detail": "Not available in private space."},
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def _require_movie_admin(user: Any) -> None:
    if not (getattr(user, "is_staff", False) or getattr(user, "is_superuser", False)):
        raise PermissionDenied(
            "Administrator privileges are required to modify movie library settings or scan."
        )


def _serialize_movie(movie: MovieItem) -> dict[str, Any]:
    subs = [
        {"index": idx, "label": str(sub.get("label") or f"字幕 {idx + 1}"), "ext": str(sub.get("ext") or "")}
        for idx, sub in enumerate(movie.subtitles_json or [])
        if isinstance(sub, dict)
    ]
    has_poster = bool(
        (movie.tmdb_poster_path and os.path.isfile(movie.tmdb_poster_path))
        or (movie.poster_path and os.path.isfile(movie.poster_path))
    )
    return {
        "id": movie.pk,
        "title": movie.title,
        "rel_dir": movie.rel_dir,
        "file_name": os.path.basename(movie.file_path),
        "duration_sec": movie.duration_sec,
        "width": movie.width,
        "height": movie.height,
        "file_size": movie.file_size,
        "has_poster": has_poster,
        "subtitles": subs,
        "tmdb_id": movie.tmdb_id,
        "overview": movie.overview,
        "rating": movie.rating,
        "release_year": movie.release_year,
        "genres": list(movie.genres_json or []),
        "position_sec": movie.position_sec,
        "last_watched_at": movie.last_watched_at.isoformat() if movie.last_watched_at else None,
    }


def _config_payload(config: MovieLibraryConfig) -> dict[str, Any]:
    return {
        "root_path": config.root_path,
        "has_tmdb_key": bool((config.tmdb_api_key or "").strip()),
        "tmdb_enabled": bool(config.tmdb_enabled),
        "last_scanned_at": config.last_scanned_at.isoformat() if config.last_scanned_at else None,
    }


class MovieConfigView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=MovieConfigSerializer)
    def get(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        config, _ = MovieLibraryConfig.objects.get_or_create(owner=request_user(request))
        return Response(_config_payload(config))

    @extend_schema(request=MovieConfigPatchSerializer, responses=MovieConfigSerializer)
    def patch(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        _require_movie_admin(user)
        config, _ = MovieLibraryConfig.objects.get_or_create(owner=user)
        body = parse_body(request, MovieConfigPatchSerializer)
        if "root_path" in body:
            config.root_path = str(body["root_path"]).strip()
        if "tmdb_api_key" in body:
            config.tmdb_api_key = str(body["tmdb_api_key"]).strip()
        if "tmdb_enabled" in body:
            config.tmdb_enabled = bool(body["tmdb_enabled"])
        config.save()
        return Response(_config_payload(config))


class MovieScanView(APIView):
    permission_classes = (IsAuthenticated,)

    def post(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        _require_movie_admin(user)
        return Response(scan_movie_library(user))


class MovieScrapeView(APIView):
    permission_classes = (IsAuthenticated,)

    def post(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        _require_movie_admin(user)
        body = parse_body(request, MovieScrapeRequestSerializer) if request.data else {}
        movie_id = body.get("movie_id")
        return Response(scrape_movie_library(user, movie_id=movie_id))


class MovieListView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=MovieListResponseSerializer)
    def get(self, request: Request) -> Response:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        base_qs = MovieItem.objects.filter(owner=user)

        q = str(request.query_params.get("q") or "").strip()
        folder = str(request.query_params.get("folder") or "").strip()
        year = str(request.query_params.get("year") or "").strip()
        genre = str(request.query_params.get("genre") or "").strip()
        continue_only = str(request.query_params.get("continue_watching") or "").lower() in ("1", "true")

        blocked_paths = private_movie_paths()
        blocked_ids: list[int] = []
        folders_set: set[str] = set()
        years_set: set[int] = set()
        genres_set: set[str] = set()
        for pk, file_path, rel_dir, release_year, genres_json in base_qs.values_list(
            "pk", "file_path", "rel_dir", "release_year", "genres_json"
        ):
            if is_private_movie_path(file_path, blocked_paths):
                blocked_ids.append(pk)
                continue
            if rel_dir:
                folders_set.add(rel_dir)
            if release_year is not None:
                years_set.add(release_year)
            if isinstance(genres_json, list):
                genres_set.update(str(x) for x in genres_json if x)

        public_qs = base_qs.exclude(pk__in=blocked_ids) if blocked_ids else base_qs
        qs = public_qs
        if q:
            qs = qs.filter(Q(title__icontains=q) | Q(file_path__icontains=q))
        if folder:
            qs = qs.filter(rel_dir=folder)
        if year.isdigit():
            qs = qs.filter(release_year=int(year))
        if continue_only:
            qs = qs.filter(position_sec__gt=0).order_by("-last_watched_at", "id")
        else:
            qs = qs.order_by("title", "id")

        raw_page = request.query_params.get("page")
        raw_page_size = request.query_params.get("page_size")
        paginated = (raw_page is not None and raw_page != "") or (
            raw_page_size is not None and raw_page_size != ""
        )
        if paginated:
            page = _parse_int(raw_page, 1, 1, MAX_MOVIE_PAGE)
            page_size = _parse_int(
                raw_page_size, DEFAULT_MOVIE_PAGE_SIZE, 1, MAX_MOVIE_PAGE_SIZE
            )
            offset = (page - 1) * page_size
            if genre:
                filtered = [
                    r for r in qs if isinstance(r.genres_json, list) and genre in r.genres_json
                ]
                total = len(filtered)
                page_rows = filtered[offset : offset + page_size]
            else:
                total = qs.count()
                page_rows = list(qs[offset : offset + page_size])
            has_more = (offset + len(page_rows)) < total
        else:
            if genre:
                page_rows = [
                    r for r in qs if isinstance(r.genres_json, list) and genre in r.genres_json
                ]
            else:
                page_rows = list(qs)
            total = len(page_rows)
            page = 1
            page_size = total
            has_more = False

        folders = sorted(folders_set)
        years = sorted(years_set, reverse=True)
        continue_rows = list(
            public_qs.filter(position_sec__gt=0).order_by("-last_watched_at", "id")[:12]
        )
        return Response(
            {
                "items": [_serialize_movie(r) for r in page_rows],
                "continue_watching": [_serialize_movie(r) for r in continue_rows],
                "folders": folders,
                "years": years,
                "genres": sorted(genres_set),
                "total": total,
                "page": page,
                "page_size": page_size,
                "has_more": has_more,
            }
        )


class MovieDetailView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=MovieItemSerializer)
    def get(self, request: Request, movie_id: int) -> Response:
        if blocked := _door_blocked():
            return blocked
        movie = MovieItem.objects.filter(owner=request_user(request), pk=movie_id).first()
        if movie is None or is_private_movie_path(movie.file_path):
            raise NotFound("Movie not found.")
        return Response(_serialize_movie(movie))


class MovieProgressView(APIView):
    permission_classes = (IsAuthenticated,)

    def post(self, request: Request, movie_id: int) -> Response:
        if blocked := _door_blocked():
            return blocked
        movie = MovieItem.objects.filter(owner=request_user(request), pk=movie_id).first()
        if movie is None or is_private_movie_path(movie.file_path):
            raise NotFound("Movie not found.")
        body = parse_body(request, MovieProgressPatchSerializer)
        movie.position_sec = max(0.0, float(body["position_sec"]))
        if "duration_sec" in body and body["duration_sec"] is not None:
            movie.duration_sec = max(0.0, float(body["duration_sec"]))
        movie.last_watched_at = timezone.now()
        movie.save(update_fields=["position_sec", "duration_sec", "last_watched_at"])
        return Response({"id": movie.pk, "position_sec": movie.position_sec, "duration_sec": movie.duration_sec})


class MovieStreamView(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request: Request, movie_id: int) -> HttpResponseBase:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        config = MovieLibraryConfig.objects.filter(owner=user).first()
        movie = MovieItem.objects.filter(owner=user, pk=movie_id).first()
        if movie is None or config is None or not config.root_path:
            raise NotFound("Movie not found.")

        if is_private_movie_path(movie.file_path):
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)
        try:
            root = validate_movie_root_path(config.root_path)
        except ValueError:
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)
        if not is_valid_path(movie.file_path, root) or not resolves_inside(movie.file_path, root):
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)
        if not os.path.isfile(movie.file_path):
            raise NotFound("Movie file missing on disk.")

        content_type, _ = mimetypes.guess_type(movie.file_path)
        handle = open(movie.file_path, "rb")
        size = file_size(handle)
        return ranged_response(
            handle,
            size,
            request.META.get("HTTP_RANGE"),
            content_type=content_type or "video/mp4",
        )


class MoviePosterView(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request: Request, movie_id: int) -> HttpResponseBase:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        config = MovieLibraryConfig.objects.filter(owner=user).first()
        movie = MovieItem.objects.filter(owner=user, pk=movie_id).first()
        if movie is None or config is None:
            raise NotFound("Movie not found.")
        if is_private_movie_path(movie.file_path):
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)

        try:
            root = validate_movie_root_path(config.root_path) if config.root_path else ""
        except ValueError:
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)
        poster = ensure_generated_poster(movie, root) if root else (movie.tmdb_poster_path or movie.poster_path)
        if not poster or not os.path.isfile(poster):
            raise NotFound("Poster not available.")
        content_type, _ = mimetypes.guess_type(poster)
        return FileResponse(open(poster, "rb"), content_type=content_type or "image/jpeg")


class MovieSubtitleView(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request: Request, movie_id: int, sub_index: int) -> HttpResponseBase:
        if blocked := _door_blocked():
            return blocked
        user = request_user(request)
        config = MovieLibraryConfig.objects.filter(owner=user).first()
        movie = MovieItem.objects.filter(owner=user, pk=movie_id).first()
        if movie is None or config is None or not config.root_path:
            raise NotFound("Subtitle not found.")
        if is_private_movie_path(movie.file_path):
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)
        try:
            root = validate_movie_root_path(config.root_path)
        except ValueError:
            return Response({"detail": "Access denied."}, status=status.HTTP_403_FORBIDDEN)

        subs = movie.subtitles_json or []
        if sub_index < 0 or sub_index >= len(subs):
            raise NotFound("Subtitle index out of range.")
        entry = subs[sub_index]
        sub_path = str(entry.get("path") or "") if isinstance(entry, dict) else ""
        vtt = load_subtitle_as_vtt(sub_path, root)
        if vtt is None:
            raise NotFound("Subtitle unreadable.")
        return HttpResponse(vtt, content_type="text/vtt; charset=utf-8")
