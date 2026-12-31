"""Filename title/year parser and optional TMDB metadata scraper."""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

import requests
from django.conf import settings

from api.models.movie_library import MovieItem, MovieLibraryConfig
from api.models.user import User

logger = logging.getLogger(__name__)

TMDB_API_BASE = "https://api.themoviedb.org/3"
TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/w500"

_YEAR_RE = re.compile(r"[\s._(\[-]+((?:19|20)\d{2})(?:[\s._)\]-]|$)")
_NOISE_RE = re.compile(
    r"\b(?:2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|hdtv|"
    r"x264|x265|hevc|h\.?264|h\.?265|10bit|hdr|dv|dolby|atmos|dts|aac|remux)\b",
    re.IGNORECASE,
)


def parse_title_and_year(filename: str) -> tuple[str, int | None]:
    """Extract a clean human title and optional release year from a movie filename."""
    stem = Path(filename).stem
    year: int | None = None
    match = _YEAR_RE.search(stem)
    if match:
        year = int(match.group(1))
        stem = stem[: match.start()]
    stem = _NOISE_RE.sub(" ", stem)
    stem = re.sub(r"[._]+", " ", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" -_[]()")
    return (stem or Path(filename).stem), year


def tmdb_posters_dir() -> Path:
    path = Path(settings.BASE_DATA) / "movies" / "tmdb_posters"
    path.mkdir(parents=True, exist_ok=True)
    return path


def scrape_movie_item(movie: MovieItem, api_key: str) -> bool:
    """Fetch TMDB metadata & poster for one movie. Fails silently on missing key or offline."""
    key = (api_key or "").strip()
    if not key:
        return False

    query_title, query_year = parse_title_and_year(os.path.basename(movie.file_path))
    params: dict[str, Any] = {
        "api_key": key,
        "query": movie.title or query_title,
        "language": "zh-CN",
    }
    if movie.release_year or query_year:
        params["year"] = movie.release_year or query_year

    try:
        resp = requests.get(f"{TMDB_API_BASE}/search/movie", params=params, timeout=15)
        resp.raise_for_status()
        results = (resp.json() or {}).get("results") or []
        if not results:
            return False
        hit = results[0]
        tmdb_id = hit.get("id")
        if not isinstance(tmdb_id, int):
            return False

        movie.tmdb_id = tmdb_id
        if hit.get("title"):
            movie.title = str(hit["title"])
        if hit.get("overview"):
            movie.overview = str(hit["overview"])
        if hit.get("vote_average") is not None:
            movie.rating = round(float(hit["vote_average"]), 1)
        release_date = str(hit.get("release_date") or "")
        if len(release_date) >= 4 and release_date[:4].isdigit():
            movie.release_year = int(release_date[:4])

        # Fetch detail for Chinese genre names.
        try:
            detail_resp = requests.get(
                f"{TMDB_API_BASE}/movie/{tmdb_id}",
                params={"api_key": key, "language": "zh-CN"},
                timeout=15,
            )
            detail_resp.raise_for_status()
            genres = (detail_resp.json() or {}).get("genres") or []
            movie.genres_json = [str(g["name"]) for g in genres if isinstance(g, dict) and g.get("name")]
        except Exception:
            logger.debug("tmdb: detail fetch skipped for %s", tmdb_id, exc_info=True)

        poster_rel = hit.get("poster_path")
        if isinstance(poster_rel, str) and poster_rel.startswith("/"):
            try:
                img_resp = requests.get(f"{TMDB_IMAGE_BASE}{poster_rel}", timeout=20)
                img_resp.raise_for_status()
                dest = tmdb_posters_dir() / f"tmdb_{tmdb_id}.jpg"
                dest.write_bytes(img_resp.content)
                movie.tmdb_poster_path = str(dest)
            except Exception:
                logger.debug("tmdb: poster download skipped for %s", tmdb_id, exc_info=True)

        movie.save()
        return True
    except Exception:
        logger.debug("tmdb: scrape failed gracefully for %s", movie.title, exc_info=True)
        return False


def scrape_movie_library(user: User, movie_id: int | None = None) -> dict[str, Any]:
    """Scrape a single movie or all movies for ``user``. Degrades silently without API key."""
    config = MovieLibraryConfig.objects.filter(owner=user).first()
    api_key = (config.tmdb_api_key or "").strip() if config else ""
    if not api_key:
        return {"scraped": 0, "skipped": 0, "configured": False}

    qs = MovieItem.objects.filter(owner=user)
    if movie_id is not None:
        qs = qs.filter(pk=movie_id)
    movies = list(qs.order_by("pk"))

    scraped = 0
    skipped = 0
    for movie in movies:
        if scrape_movie_item(movie, api_key):
            scraped += 1
        else:
            skipped += 1
    return {"scraped": scraped, "skipped": skipped, "configured": True}
