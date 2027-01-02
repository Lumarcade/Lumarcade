"""Windows-only 0-second pending folder listing and safe stream endpoints."""

from __future__ import annotations

import datetime
import functools
import hashlib
import heapq
import mimetypes
import os
import threading
import time
from collections import OrderedDict
from typing import Any

from django.db.models import Q
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.mime import (
    IMAGE_EXTENSIONS,
    RAW_EXTENSIONS,
    VIDEO_EXTENSIONS,
    extension,
)
from api.models import File, Photo, User
from api.models.scopes import private_door_open
from api.photos.paths import (
    excluded_folders,
    folder_path_q,
    is_staged_for_deletion,
    is_valid_path,
    library_roots,
    resolves_inside,
)
from api.runtime.being_written import being_written
from api.serializers.windows import PendingFolderResponseSerializer
from api.serving.http_range import file_size, ranged_response

SUPPORTED_PENDING_EXTENSIONS = IMAGE_EXTENSIONS | VIDEO_EXTENSIONS | RAW_EXTENSIONS
MAX_PENDING_ITEMS = 200
_CACHE_TTL_SECONDS = 2.0
_CACHE_MAX_ENTRIES = 128

_cache_lock = threading.Lock()
_pending_cache: OrderedDict[tuple[int, str, int, int], tuple[float, dict[str, Any]]] = (
    OrderedDict()
)


@functools.total_ordering
class _ReverseText:
    __slots__ = ("value",)

    def __init__(self, value: str) -> None:
        self.value = value

    def __lt__(self, other: _ReverseText) -> bool:
        return self.value > other.value

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, _ReverseText):
            return NotImplemented
        return self.value == other.value


def _parse_pending_limit(raw: str | None) -> int:
    if raw is None or raw == "":
        return MAX_PENDING_ITEMS
    try:
        return max(1, min(MAX_PENDING_ITEMS, int(raw)))
    except ValueError:
        return MAX_PENDING_ITEMS


def clear_pending_folder_cache() -> None:
    """Clear the short-lived pending folder listing cache (used by tests)."""
    with _cache_lock:
        _pending_cache.clear()


def _resolve_within_roots(user: User, raw_path: str) -> tuple[str, list[str]]:
    """Resolve ``raw_path`` inside ``user``'s library roots, blocking traversal/symlinks."""
    cleaned = raw_path.strip()
    if not cleaned:
        raise ValidationError("Path is required.")

    roots = library_roots(user)
    if not roots:
        raise PermissionDenied("User scan directory not configured.")

    candidate = cleaned if os.path.isabs(cleaned) else os.path.join(roots[0], cleaned)
    if not any(is_valid_path(candidate, root) for root in roots):
        raise PermissionDenied("Access denied - path is outside your scan directory.")
    if not any(resolves_inside(candidate, root) for root in roots):
        raise PermissionDenied("Access denied - symlink escapes your scan directory.")

    excluded = excluded_folders(user)
    if any(
        is_valid_path(candidate, ex) or resolves_inside(candidate, ex)
        for ex in excluded
    ):
        raise PermissionDenied("Access denied - folder is excluded from your library.")

    return os.path.realpath(candidate), roots


def _norm_variants(path: str) -> tuple[str, str]:
    return (
        os.path.normcase(os.path.abspath(path)),
        os.path.normcase(os.path.realpath(path)),
    )


def _known_folder_paths(user: User, real_folder: str) -> set[str]:
    """Return normalized file paths already tracked by ``user`` in ``real_folder``.

    Includes ``out_of_library=True`` and ``hidden=True`` photos so private-space
    source files are never exposed in the main-library pending diff.
    """
    owned = Photo.objects.owned_by(user)
    known: set[str] = set()

    file_paths = (
        File.objects.filter(photo__in=owned)
        .filter(folder_path_q("path", real_folder))
        .values_list("path", flat=True)
    )
    for path in file_paths:
        if path:
            known.update(_norm_variants(path))

    main_paths = (
        owned.filter(main_file__isnull=False)
        .filter(folder_path_q("main_file__path", real_folder))
        .values_list("main_file__path", flat=True)
    )
    for path in main_paths:
        if path:
            known.update(_norm_variants(path))

    return known


def _is_private_or_hidden_file(user: User, real_file: str) -> bool:
    """Return True if ``real_file`` belongs to a private or hidden photo of ``user``."""
    parent = os.path.dirname(real_file)
    owned = Photo.objects.owned_by(user).filter(Q(out_of_library=True) | Q(hidden=True))
    target = os.path.normcase(real_file)

    matching_files = (
        File.objects.filter(photo__in=owned)
        .filter(folder_path_q("path", parent))
        .values_list("path", flat=True)
    )
    for path in matching_files:
        if path and target in _norm_variants(path):
            return True

    matching_main = (
        owned.filter(main_file__isnull=False)
        .filter(folder_path_q("main_file__path", parent))
        .values_list("main_file__path", flat=True)
    )
    for path in matching_main:
        if path and target in _norm_variants(path):
            return True

    return False


def _pending_item_id(real_path: str, size: int, mtime_ns: int) -> str:
    digest = hashlib.blake2b(
        f"{real_path}:{size}:{mtime_ns}".encode("utf-8", errors="surrogatepass"),
        digest_size=12,
    ).hexdigest()
    return f"pending-{digest}"


def _scan_pending_folder(
    user: User,
    real_folder: str,
    roots: list[str],
    *,
    limit: int | None = None,
) -> dict[str, Any]:
    effective_limit = max(1, MAX_PENDING_ITEMS if limit is None else int(limit))
    known = _known_folder_paths(user, real_folder)
    total = 0
    top_heap: list[tuple[int, _ReverseText, str, str, str, str, int, float]] = []

    with os.scandir(real_folder) as entries:
        for entry in entries:
            name = entry.name
            if name.startswith(".") or is_staged_for_deletion(name):
                continue
            ext = extension(name)
            if ext not in SUPPORTED_PENDING_EXTENSIONS:
                continue
            try:
                if not entry.is_file(follow_symlinks=True):
                    continue
                entry_real = os.path.realpath(entry.path)
                if not any(resolves_inside(entry_real, root) for root in roots):
                    continue
                abs_norm, real_norm = _norm_variants(entry.path)
                if abs_norm in known or real_norm in known:
                    continue
                st = entry.stat(follow_symlinks=True)
            except OSError:
                continue

            total += 1
            cand = (
                st.st_mtime_ns,
                _ReverseText(name.lower()),
                entry_real,
                entry.path,
                name,
                ext,
                st.st_size,
                st.st_mtime,
            )
            if len(top_heap) < effective_limit:
                heapq.heappush(top_heap, cand)
            elif top_heap[0] < cand:
                heapq.heapreplace(top_heap, cand)

    top_heap.sort(key=lambda row: (-row[0], row[1].value))
    items: list[dict[str, Any]] = []
    for mtime_ns, _rev_name, entry_real, entry_path, name, ext, size, mtime in top_heap:
        kind = "video" if ext in VIDEO_EXTENSIONS else "image"
        mtime_dt = datetime.datetime.fromtimestamp(mtime, tz=datetime.UTC)
        items.append(
            {
                "id": _pending_item_id(entry_real, size, mtime_ns),
                "name": name,
                "path": entry_real,
                "kind": kind,
                "size": size,
                "mtime": mtime_dt.isoformat(),
                "is_writing": being_written(entry_path),
            }
        )

    return {
        "folder": real_folder,
        "items": items,
        "total": total,
        "truncated": total > effective_limit,
    }


def _no_store_response(data: dict[str, Any], http_status: int) -> Response:
    response = Response(data, status=http_status)
    response["Cache-Control"] = "no-store"
    return response


class PendingFolderItemsView(APIView):
    """List uningested media files in a single folder within the user's scan roots."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=PendingFolderResponseSerializer)
    def get(self, request: Request) -> Response:
        if private_door_open():
            return _no_store_response(
                {"detail": "Not available in private space."},
                status.HTTP_403_FORBIDDEN,
            )

        raw_path = request.query_params.get("path", "")
        user = request_user(request)
        real_folder, roots = _resolve_within_roots(user, raw_path)
        if not os.path.isdir(real_folder):
            raise ValidationError("Path is not a directory.")

        try:
            dir_mtime_ns = os.stat(real_folder).st_mtime_ns
        except OSError as exc:
            raise ValidationError("Directory is not readable.") from exc

        effective_limit = _parse_pending_limit(request.query_params.get("limit"))
        cache_key = (int(user.pk), real_folder, dir_mtime_ns, effective_limit)
        now = time.monotonic()
        with _cache_lock:
            cached = _pending_cache.get(cache_key)
            if cached is not None and (now - cached[0]) < _CACHE_TTL_SECONDS:
                _pending_cache.move_to_end(cache_key)
                return _no_store_response(cached[1], status.HTTP_200_OK)

        payload = _scan_pending_folder(user, real_folder, roots, limit=effective_limit)
        with _cache_lock:
            _pending_cache[cache_key] = (now, payload)
            _pending_cache.move_to_end(cache_key)
            while len(_pending_cache) > _CACHE_MAX_ENTRIES:
                _pending_cache.popitem(last=False)

        return _no_store_response(payload, status.HTTP_200_OK)


class PendingFolderStreamView(APIView):
    """Stream an uningested media file directly with Range support and strict ownership checks."""

    permission_classes = (IsAuthenticated,)

    def get(self, request: Request) -> Response:
        if private_door_open():
            return _no_store_response(
                {"detail": "Not available in private space."},
                status.HTTP_403_FORBIDDEN,
            )

        raw_path = request.query_params.get("path", "")
        user = request_user(request)
        real_file, _ = _resolve_within_roots(user, raw_path)

        if extension(real_file) not in SUPPORTED_PENDING_EXTENSIONS:
            raise NotFound("Unsupported media file.")
        if not os.path.isfile(real_file):
            raise NotFound("File not found.")
        if _is_private_or_hidden_file(user, real_file):
            return _no_store_response(
                {"detail": "File not found."},
                status.HTTP_404_NOT_FOUND,
            )

        try:
            handle = open(real_file, "rb")
        except OSError as exc:
            raise NotFound("File cannot be opened.") from exc

        content_type, _ = mimetypes.guess_type(real_file)
        response = ranged_response(
            handle,
            file_size(handle),
            request.META.get("HTTP_RANGE"),
            content_type=content_type or "application/octet-stream",
        )
        response["Cache-Control"] = "private, no-cache"
        return response
