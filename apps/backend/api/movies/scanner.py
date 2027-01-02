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
from api.models.photo import Photo
from api.models.user import User
from api.movies.tmdb import parse_title_and_year
from api.photos.paths import is_valid_path, resolves_inside
from api.vault import storage as vault_storage
from api.vault.models import VaultItem
from api.video import frames

logger = logging.getLogger(__name__)

SUBTITLE_EXTENSIONS = {".srt", ".vtt", ".ass"}
FOLDER_POSTER_STEMS = ("poster", "cover", "folder")
MAX_REPORTED_WALK_ERRORS = 20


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


def _forbidden_movie_roots() -> list[str]:
    roots = [
        str(vault_storage.vault_root()),
        str(Path(settings.BASE_DATA) / "db"),
        str(Path(settings.BASE_DATA)),
    ]
    db_name = str(settings.DATABASES.get("default", {}).get("NAME") or "")
    if (
        db_name
        and db_name != ":memory:"
        and not db_name.startswith("file:")
        and os.path.isabs(db_name)
    ):
        roots.append(str(Path(db_name).resolve().parent))
    return roots


def validate_movie_root_path(raw_path: str) -> str:
    cleaned = (raw_path or "").strip()
    if not cleaned:
        return ""
    if "\x00" in cleaned or not os.path.isabs(cleaned):
        raise ValueError("Movie root path must be an absolute directory path.")
    real_path = os.path.realpath(cleaned)
    if not os.path.isdir(real_path):
        raise ValueError("Movie root directory does not exist.")
    for forbidden in _forbidden_movie_roots():
        if resolves_inside(real_path, forbidden) or resolves_inside(forbidden, real_path):
            raise ValueError(
                "Movie root path cannot overlap internal data, database, or private vault directories."
            )
    allowed_roots = getattr(settings, "MOVIE_LIBRARY_ALLOWED_ROOTS", None)
    if allowed_roots:
        if not any(
            resolves_inside(real_path, allowed) for allowed in allowed_roots if allowed
        ):
            raise ValueError("Movie root path is outside allowed directories.")
    return real_path


def _norm_path_variants(path: str) -> set[str]:
    if not path:
        return set()
    return {
        os.path.normcase(os.path.realpath(path)),
        os.path.normcase(os.path.abspath(path)),
    }


def private_movie_paths() -> set[str]:
    blocked: set[str] = set()
    queries = (
        VaultItem.objects.exclude(source_path="").values_list("source_path", flat=True),
        VaultItem.objects.exclude(photo__main_file__isnull=True).values_list(
            "photo__main_file__path", flat=True
        ),
        Photo.objects.filter(out_of_library=True)
        .exclude(main_file__isnull=True)
        .values_list("main_file__path", flat=True),
        Photo.objects.filter(out_of_library=True)
        .exclude(files__path__isnull=True)
        .values_list("files__path", flat=True),
    )
    for qs in queries:
        for path in qs:
            if path:
                blocked.update(_norm_path_variants(str(path)))
    return blocked


def is_private_movie_path(
    file_path: str, blocked_paths: set[str] | None = None
) -> bool:
    if not file_path:
        return True
    for forbidden in _forbidden_movie_roots():
        if forbidden == str(Path(settings.BASE_DATA)):
            continue
        if resolves_inside(file_path, forbidden):
            return True
    blocked = private_movie_paths() if blocked_paths is None else blocked_paths
    return bool(_norm_path_variants(file_path) & blocked)


def scan_movie_library(user: User) -> dict[str, Any]:
    """Recursively scan the user's configured movie root and sync MovieItem rows."""
    config, _ = MovieLibraryConfig.objects.get_or_create(owner=user)
    raw_root = (config.root_path or "").strip()
    if not raw_root:
        return {
            "scanned": 0,
            "added": 0,
            "updated": 0,
            "removed": 0,
            "incomplete": True,
            "skipped_prune": True,
            "walk_error_count": 0,
            "walk_errors": [],
            "error": "root_not_configured",
        }
    if not os.path.isdir(raw_root):
        return {
            "scanned": 0,
            "added": 0,
            "updated": 0,
            "removed": 0,
            "incomplete": True,
            "skipped_prune": True,
            "walk_error_count": 1,
            "walk_errors": [
                {
                    "path": "",
                    "error": "Root directory does not exist or is not accessible.",
                }
            ],
            "error": "root_not_accessible",
        }

    try:
        real_root = validate_movie_root_path(raw_root)
    except ValueError:
        return {
            "scanned": 0,
            "added": 0,
            "updated": 0,
            "removed": 0,
            "incomplete": True,
            "skipped_prune": True,
            "walk_error_count": 0,
            "walk_errors": [],
            "error": "invalid_root",
        }

    walk_error_count = 0
    walk_errors: list[dict[str, str]] = []

    def _record_walk_error(exc: OSError, fallback_path: str = "") -> None:
        nonlocal walk_error_count
        walk_error_count += 1
        err_path = str(getattr(exc, "filename", None) or fallback_path or "")
        rel = ""
        if err_path:
            try:
                rel = os.path.relpath(err_path, real_root).replace("\\", "/")
                if rel == ".":
                    rel = ""
                elif rel.startswith(".."):
                    rel = os.path.basename(err_path)
            except ValueError:
                rel = os.path.basename(err_path)
        if len(walk_errors) < MAX_REPORTED_WALK_ERRORS:
            walk_errors.append(
                {
                    "path": rel,
                    "error": f"{type(exc).__name__}: {exc.strerror or exc}",
                }
            )
        logger.warning("movies: scan error under root (%s): %s", rel or "<root>", exc)

    try:
        with os.scandir(real_root):
            pass
    except OSError as exc:
        _record_walk_error(exc, real_root)
        return {
            "scanned": 0,
            "added": 0,
            "updated": 0,
            "removed": 0,
            "incomplete": True,
            "skipped_prune": True,
            "walk_error_count": walk_error_count,
            "walk_errors": walk_errors,
            "error": "root_unreadable",
        }

    blocked_paths = private_movie_paths()
    forbidden_dirs = _forbidden_movie_roots()
    seen_paths: set[str] = set()
    added = 0
    updated = 0

    try:
        for dirpath, dirnames, filenames in os.walk(real_root, onerror=_record_walk_error):
            dirnames[:] = [
                d
                for d in dirnames
                if not any(
                    resolves_inside(os.path.join(dirpath, d), forbidden)
                    for forbidden in forbidden_dirs
                )
            ]
            if not _is_safe_child(dirpath, real_root) and os.path.realpath(dirpath) != real_root:
                continue
            for fname in filenames:
                if extension(fname) not in VIDEO_EXTENSIONS:
                    continue
                full_path = os.path.join(dirpath, fname)
                if not _is_safe_child(full_path, real_root):
                    continue
                real_file = os.path.realpath(full_path)
                if is_private_movie_path(real_file, blocked_paths):
                    continue
                seen_paths.add(real_file)

                try:
                    size = os.path.getsize(real_file)
                except OSError as exc:
                    _record_walk_error(exc, real_file)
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
    except OSError as exc:
        _record_walk_error(exc, real_root)

    incomplete = walk_error_count > 0
    skipped_prune = incomplete
    removed = 0
    if not incomplete:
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
        "incomplete": incomplete,
        "skipped_prune": skipped_prune,
        "walk_error_count": walk_error_count,
        "walk_errors": walk_errors,
    }
