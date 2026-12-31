"""Recursive scanner for the standalone movie library with strict path containment."""

from __future__ import annotations

import hashlib
import logging
import os
from pathlib import Path
from typing import Any

from django.conf import settings
from django.utils import timezone

from api.mime import IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, extension
from api.models.movie_library import MovieItem, MovieLibraryConfig
from api.models.user import User
from api.movies.tmdb import parse_title_and_year
from api.photos.paths import is_valid_path, resolves_inside
from api.video import frames

logger = logging.getLogger(__name__)

SUBTITLE_EXTENSIONS = {".srt", ".vtt", ".ass"}
FOLDER_POSTER_STEMS = ("poster", "cover", "folder")


def posters_cache_dir() -> Path:
    path = Path(settings.BASE_DATA) / "movies" / "posters"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _is_safe_child(candidate: str, root: str) -> bool:
    return is_valid_path(candidate, root) and resolves_inside(candidate, root)


def _find_local_poster(video_path: str, root: str) -> str:
    parent = Path(video_path).parent
    stem = Path(video_path).stem.lower()
    try:
        entries = list(parent.iterdir())
    except OSError:
        return ""

    # 1. Exact same-stem image (e.g. Movie.mp4 -> Movie.jpg).
    for entry in entries:
        if not entry.is_file():
            continue
        if extension(entry.name) in IMAGE_EXTENSIONS and entry.stem.lower() == stem:
            resolved = str(entry)
            if _is_safe_child(resolved, root):
                return resolved

    # 2. Folder poster/cover/folder image.
    for entry in entries:
        if not entry.is_file():
            continue
        if extension(entry.name) in IMAGE_EXTENSIONS and entry.stem.lower() in FOLDER_POSTER_STEMS:
            resolved = str(entry)
            if _is_safe_child(resolved, root):
                return resolved

    return ""


def _discover_subtitles(video_path: str, root: str) -> list[dict[str, str]]:
    parent = Path(video_path).parent
    stem = Path(video_path).stem
    stem_lower = stem.lower()
    found: list[dict[str, str]] = []
    try:
        entries = sorted(parent.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return found

    for entry in entries:
        if not entry.is_file():
            continue
        ext = extension(entry.name)
        if ext not in SUBTITLE_EXTENSIONS:
            continue
        sub_stem = entry.stem
        sub_lower = sub_stem.lower()
        # Match exact stem or language-suffixed stem (e.g. Movie.zh.srt, Movie.chs.ass).
        if sub_lower == stem_lower or sub_lower.startswith(f"{stem_lower}."):
            resolved = str(entry)
            if not _is_safe_child(resolved, root):
                continue
            label = sub_stem[len(stem) :].lstrip(".") or "默认字幕"
            found.append(
                {
                    "path": resolved,
                    "label": label,
                    "ext": ext,
                    "filename": entry.name,
                }
            )
    return found


def ensure_generated_poster(movie: MovieItem, root: str) -> str:
    """Return an existing poster path, or lazily grab a widescreen frame cached on disk."""
    if movie.tmdb_poster_path and os.path.isfile(movie.tmdb_poster_path):
        return movie.tmdb_poster_path
    if movie.poster_path and os.path.isfile(movie.poster_path):
        return movie.poster_path
    if not movie.file_path or not os.path.isfile(movie.file_path) or not _is_safe_child(movie.file_path, root):
        return ""

    digest = hashlib.sha1(movie.file_path.encode("utf-8")).hexdigest()[:20]
    target = posters_cache_dir() / f"{digest}.jpg"
    if target.is_file() and target.stat().st_size > 0:
        movie.poster_path = str(target)
        movie.save(update_fields=["poster_path"])
        return str(target)

    seek_at = max(1.0, movie.duration_sec * 0.25) if movie.duration_sec > 0 else 5.0
    try:
        frames.grab_frame(movie.file_path, seek_at, str(target), max_width=640)
    except frames.FrameError:
        return ""
    if target.is_file() and target.stat().st_size > 0:
        movie.poster_path = str(target)
        movie.save(update_fields=["poster_path"])
        return str(target)
    return ""


def scan_movie_library(user: User) -> dict[str, Any]:
    """Recursively scan the user's configured movie root and sync MovieItem rows."""
    config, _ = MovieLibraryConfig.objects.get_or_create(owner=user)
    raw_root = (config.root_path or "").strip()
    if not raw_root or not os.path.isdir(raw_root):
        return {"scanned": 0, "added": 0, "updated": 0, "removed": 0, "error": "root_not_configured"}

    real_root = os.path.realpath(raw_root)
    seen_paths: set[str] = set()
    added = 0
    updated = 0

    for dirpath, _dirnames, filenames in os.walk(real_root):
        if not _is_safe_child(dirpath, real_root) and os.path.realpath(dirpath) != real_root:
            continue
        for fname in filenames:
            if extension(fname) not in VIDEO_EXTENSIONS:
                continue
            full_path = os.path.join(dirpath, fname)
            if not _is_safe_child(full_path, real_root):
                continue
            real_file = os.path.realpath(full_path)
            seen_paths.add(real_file)

            try:
                size = os.path.getsize(real_file)
            except OSError:
                size = 0

            rel_dir = os.path.relpath(os.path.dirname(real_file), real_root)
            if rel_dir == ".":
                rel_dir = ""
            parsed_title, parsed_year = parse_title_and_year(fname)
            poster = _find_local_poster(real_file, real_root)
            subtitles = _discover_subtitles(real_file, real_root)

            item, created = MovieItem.objects.get_or_create(
                owner=user,
                file_path=real_file,
                defaults={
                    "rel_dir": rel_dir.replace("\\", "/"),
                    "title": parsed_title,
                    "release_year": parsed_year,
                    "file_size": size,
                    "poster_path": poster,
                    "subtitles_json": subtitles,
                },
            )
            if created:
                added += 1
            else:
                changed_fields: list[str] = []
                norm_rel = rel_dir.replace("\\", "/")
                if item.rel_dir != norm_rel:
                    item.rel_dir = norm_rel
                    changed_fields.append("rel_dir")
                if item.file_size != size:
                    item.file_size = size
                    changed_fields.append("file_size")
                if poster and item.poster_path != poster:
                    item.poster_path = poster
                    changed_fields.append("poster_path")
                if item.subtitles_json != subtitles:
                    item.subtitles_json = subtitles
                    changed_fields.append("subtitles_json")
                if changed_fields:
                    item.save(update_fields=changed_fields)
                    updated += 1

    removed_qs = MovieItem.objects.filter(owner=user).exclude(file_path__in=seen_paths)
    removed = removed_qs.count()
    if removed:
        removed_qs.delete()

    config.last_scanned_at = timezone.now()
    config.save(update_fields=["last_scanned_at"])

    return {
        "scanned": len(seen_paths),
        "added": added,
        "updated": updated,
        "removed": removed,
    }
