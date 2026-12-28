"""Fast metadata-only duplicate candidate detection (1.9.0.13)."""

from __future__ import annotations

import math
import time
from collections import defaultdict
from typing import Literal
from uuid import UUID

from django.db import transaction

from api.models import Photo
from api.models.duplicate import Duplicate, normalize_match_reasons
from api.models.user import User


def parse_video_length(raw: object) -> float | None:
    """Safely parse ``Photo.video_length`` (TextField) into positive finite seconds."""
    if raw is None or raw == "":
        return None
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    return value


def extra_group_match_reasons(photos: list[Photo]) -> list[str]:
    """Derive secondary metadata match reasons shared by all members of a group."""
    if len(photos) < 2:
        return []
    reasons: list[str] = []

    sizes = [p.size for p in photos]
    if all(s is not None and s > 0 for s in sizes) and len(set(sizes)) == 1:
        reasons.append("same_size")

    resolutions: list[tuple[int, int]] = []
    for photo in photos:
        meta = getattr(photo, "metadata", None)
        if meta is None or not meta.width or not meta.height or meta.width <= 0 or meta.height <= 0:
            resolutions = []
            break
        resolutions.append((meta.width, meta.height))
    if resolutions and len(set(resolutions)) == 1:
        reasons.append("same_resolution")

    if all(bool(p.video) for p in photos):
        durations = [parse_video_length(p.video_length) for p in photos]
        valid = [d for d in durations if d is not None]
        if len(valid) == len(photos) and max(valid) - min(valid) <= 1.0:
            reasons.append("duration_within_1s")

    return reasons


def _cluster_videos_by_duration(
    items: list[tuple[UUID, int, float]],
    *,
    loose: bool,
) -> list[tuple[list[UUID], list[str]]]:
    """Sort ``(photo_id, size, duration)`` by duration and group adjacent pairs within 1.0s."""
    if len(items) < 2:
        return []
    ordered = sorted(items, key=lambda row: (row[2], str(row[0])))
    clusters: list[list[tuple[UUID, int, float]]] = [[ordered[0]]]
    for item in ordered[1:]:
        prev = clusters[-1][-1]
        if item[2] - prev[2] <= 1.0:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    emitted: list[tuple[list[UUID], list[str]]] = []
    for cluster in clusters:
        if len(cluster) < 2:
            continue
        photo_ids = [row[0] for row in cluster]
        if loose:
            reasons = ["same_duration_loose"]
            sizes = [row[1] for row in cluster]
            if all(s > 0 for s in sizes) and len(set(sizes)) == 1:
                reasons.append("same_size")
        else:
            reasons = ["same_size", "duration_within_1s"]
        emitted.append((photo_ids, normalize_match_reasons(reasons)))
    return emitted


def quick_scan_duplicates(
    user: User,
    mode: Literal["strict", "loose"] = "strict",
    dry_run: bool = False,
) -> dict[str, object]:
    """Run synchronous metadata-only duplicate scan for ``user``.

    Strictly scoped to main library items (``hidden=False, in_trashcan=False,
    removed=False, out_of_library=False``). Preserves dismissed/resolved
    ``quick_match`` groups and never touches ``exact_copy`` or
    ``visual_duplicate`` groups.
    """
    started = time.perf_counter()
    rows = list(
        Photo.objects.owned_by(user)
        .filter(
            hidden=False,
            in_trashcan=False,
            removed=False,
            out_of_library=False,
        )
        .values_list(
            "id",
            "video",
            "size",
            "video_length",
            "metadata__width",
            "metadata__height",
        )
    )

    video_strict_buckets: dict[int, list[tuple[UUID, int, float]]] = defaultdict(list)
    video_loose_items: list[tuple[UUID, int, float]] = []
    photo_buckets: dict[tuple[int, int, int], list[UUID]] = defaultdict(list)

    for photo_id, is_video, size, raw_video_length, width, height in rows:
        safe_size = size if isinstance(size, int) and size > 0 else 0
        if is_video:
            duration = parse_video_length(raw_video_length)
            if duration is None:
                continue
            if mode == "loose":
                video_loose_items.append((photo_id, safe_size, duration))
            elif safe_size > 0:
                video_strict_buckets[safe_size].append((photo_id, safe_size, duration))
        else:
            if safe_size > 0 and width and height and width > 0 and height > 0:
                photo_buckets[(safe_size, width, height)].append(photo_id)

    candidates: list[tuple[list[UUID], list[str], str]] = []
    if mode == "loose":
        for photo_ids, reasons in _cluster_videos_by_duration(video_loose_items, loose=True):
            candidates.append((photo_ids, reasons, "video"))
    else:
        for bucket in video_strict_buckets.values():
            if len(bucket) < 2:
                continue
            for photo_ids, reasons in _cluster_videos_by_duration(bucket, loose=False):
                candidates.append((photo_ids, reasons, "video"))

    for photo_ids in photo_buckets.values():
        if len(photo_ids) >= 2:
            candidates.append((photo_ids, ["same_size", "same_resolution"], "photo"))

    matched_ids: set[UUID] = set()
    video_groups = 0
    photo_groups = 0
    for photo_ids, _reasons, kind in candidates:
        matched_ids.update(photo_ids)
        if kind == "video":
            video_groups += 1
        else:
            photo_groups += 1

    groups_created = 0
    groups_updated = 0
    groups_cleared = 0

    if not dry_run:
        with transaction.atomic():
            existing_quick = list(
                Duplicate.objects.owned_by(user)
                .filter(duplicate_type=Duplicate.DuplicateType.QUICK_MATCH)
                .prefetch_related("photos")
            )
            reviewed_sets: list[frozenset[UUID]] = []
            pending_by_key: dict[frozenset[UUID], Duplicate] = {}
            stale_duplicates: list[Duplicate] = []

            for dup in existing_quick:
                member_ids = frozenset(dup.photos.values_list("pk", flat=True))
                if dup.review_status in (
                    Duplicate.ReviewStatus.DISMISSED,
                    Duplicate.ReviewStatus.RESOLVED,
                ):
                    if member_ids:
                        reviewed_sets.append(member_ids)
                elif dup.review_status == Duplicate.ReviewStatus.PENDING:
                    if member_ids and member_ids not in pending_by_key:
                        pending_by_key[member_ids] = dup
                    else:
                        stale_duplicates.append(dup)

            for photo_ids, reasons, _kind in candidates:
                key = frozenset(photo_ids)
                if any(key <= reviewed for reviewed in reviewed_sets):
                    continue
                if key in pending_by_key:
                    existing = pending_by_key.pop(key)
                    if list(existing.match_reasons or []) != reasons:
                        existing.match_reasons = reasons
                        existing.save(update_fields=["match_reasons", "updated_at"])
                    existing.calculate_potential_savings()
                    groups_updated += 1
                else:
                    created = Duplicate.objects.create(
                        owner=user,
                        duplicate_type=Duplicate.DuplicateType.QUICK_MATCH,
                        match_reasons=reasons,
                    )
                    created.photos.add(*photo_ids)
                    created.calculate_potential_savings()
                    groups_created += 1

            stale_duplicates.extend(pending_by_key.values())
            if stale_duplicates:
                stale_pks = [dup.pk for dup in stale_duplicates]
                Duplicate.objects.filter(pk__in=stale_pks).delete()
                groups_cleared = len(stale_pks)

    elapsed_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    return {
        "mode": mode,
        "dry_run": dry_run,
        "groups_found": len(candidates),
        "groups_created": groups_created,
        "groups_updated": groups_updated,
        "groups_cleared": groups_cleared,
        "photos_matched": len(matched_ids),
        "video_groups": video_groups,
        "photo_groups": photo_groups,
        "elapsed_ms": elapsed_ms,
    }
