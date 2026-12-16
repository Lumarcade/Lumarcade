from __future__ import annotations

from collections import defaultdict
from typing import Any

import pyvips
from django.core.management.base import BaseCommand, CommandParser
from django.db.models import QuerySet

from api.models import Photo
from api.thumbnails import render
from api.thumbnails.covers import (
    alternate_cover_seconds,
    clamp_seconds,
    cover_seconds_for,
    video_seconds,
)

MAX_PASSES = 3


def duplicate_cover_groups() -> list[list[Photo]]:
    rows = (
        Photo.objects.filter(video=True, main_file__isnull=False)
        .exclude(perceptual_hash__isnull=True)
        .exclude(perceptual_hash="")
        .only("id", "perceptual_hash")
        .order_by("pk")
    )
    by_hash: dict[str, list[Photo]] = defaultdict(list)
    for photo in rows:
        cover_hash = photo.perceptual_hash
        if not cover_hash:
            continue
        by_hash[cover_hash].append(photo)
    return [group for group in by_hash.values() if len(group) > 1]


class Command(BaseCommand):
    help = "Rebuild every video's thumbnails from a representative frame, then split duplicate covers."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--limit", type=int, default=None)
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--dedupe-only", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        limit = options["limit"]
        dry_run = bool(options["dry_run"])
        rebuild = not options["dedupe_only"]
        videos = (
            Photo.objects.filter(video=True, main_file__isnull=False)
            .exclude(thumbnail__isnull=True)
            .select_related("thumbnail")
            .order_by("pk")
        )
        if limit:
            videos = videos[:limit]
        total = videos.count()
        self.stdout.write(f"Videos: {total}")
        if rebuild:
            self._rebuild(videos, total, dry_run)
        if not dry_run:
            self._split_duplicates(limit)
        self.stdout.write(self.style.SUCCESS("Video covers rebuilt."))

    def _rebuild(self, videos: QuerySet[Photo], total: int, dry_run: bool) -> None:
        failed = 0
        done = 0
        for photo in videos.iterator(chunk_size=50):
            done += 1
            if dry_run:
                self.stdout.write(
                    f"  {done}/{total} cover={cover_seconds_for(photo):.1f}s"
                )
                continue
            try:
                render.regenerate_thumbnails(photo.thumbnail)
            except (
                render.VideoThumbnailError,
                pyvips.Error,
                OSError,
                ValueError,
                AssertionError,
            ) as error:
                failed += 1
                self.stderr.write(f"  {photo.image_hash}: {error}")
            if done % 25 == 0 or done == total:
                self.stdout.write(f"  {done}/{total}")
        if failed:
            self.stdout.write(f"Failed: {failed}")

    def _split_duplicates(self, limit: int | None) -> None:
        for run in range(1, MAX_PASSES + 1):
            groups = duplicate_cover_groups()
            if limit:
                groups = groups[:limit]
            if not groups:
                return
            self.stdout.write(f"Dedupe pass {run}: {len(groups)} groups")
            for group in groups:
                for index, photo in enumerate(group[1:], start=1):
                    self._different_cover(photo, index)
            self.stdout.write(f"  pass {run} done")

    def _different_cover(self, photo: Photo, salt: int) -> None:
        duration = video_seconds(photo)
        current = cover_seconds_for(photo)
        choices = alternate_cover_seconds(duration, current)
        if not choices:
            return
        spread = 0.15 + 0.7 * ((salt * 37) % 97) / 97
        seconds = clamp_seconds(duration * spread, duration)
        photo.cover_seconds = seconds if abs(seconds - current) >= 1.0 else choices[0]
        photo.save(update_fields=["cover_seconds"])
        render.regenerate_thumbnails(photo.thumbnail)
