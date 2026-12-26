"""Lightweight per-photo search match reason annotation.

Computes which search dimensions (``filename``, ``ocr``, ``person``,
``location``, ``caption``, ``tag``) matched a photo for a given query string,
using constant-count bulk queries over the result page IDs.
"""

from __future__ import annotations

import os
import re
from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any
from uuid import UUID

from api.models import Face, Photo, Tag, User, UserPlace
from api.models.photo_caption import PhotoCaption
from api.models.photo_ocr import PhotoOcr
from api.models.photo_search import PhotoSearch, fold
from api.models.scopes import private_door_open
from api.search.semantic import OPENCLIP
from api.sharing.grants import LibraryGrant, LibraryViewLookup

REASON_ORDER: tuple[str, ...] = (
    "filename",
    "ocr",
    "person",
    "location",
    "caption",
    "tag",
)

_QUOTED_TERM = re.compile(r'"([^"]+)"')


def _extract_terms(query_text: str) -> list[str]:
    """Split a raw search string into deduplicated, folded terms."""
    cleaned = query_text.replace("\x00", "").strip()
    if not cleaned:
        return []
    phrases = [p.strip() for p in _QUOTED_TERM.findall(cleaned) if p.strip()]
    rest = _QUOTED_TERM.sub(" ", cleaned).replace(",", " ")
    raw_terms = [*phrases, *rest.split()]
    seen: set[str] = set()
    terms: list[str] = []
    for raw in raw_terms:
        folded = fold(raw)
        if folded and folded not in seen:
            seen.add(folded)
            terms.append(folded)
    return terms


def _contains_any(text: str | None, terms: Sequence[str]) -> bool:
    if not text:
        return False
    folded = fold(text)
    return any(term in folded for term in terms)


def _is_eligible(photo: Photo, user: User, private_open: bool) -> bool:
    if getattr(photo, "in_trashcan", False) or getattr(photo, "removed", False):
        return False
    out_of_library = bool(getattr(photo, "out_of_library", False))
    hidden = bool(getattr(photo, "hidden", False))
    if private_open:
        return out_of_library and photo.owner_id == user.id
    return not out_of_library and not hidden


def _grant_allows(
    owner_id: int,
    user: User,
    grants: Mapping[int, LibraryGrant] | LibraryViewLookup | None,
    switch: str,
) -> bool:
    if owner_id == user.id:
        return True
    if not grants:
        return False
    grant = (
        grants.for_owner(owner_id)
        if isinstance(grants, LibraryViewLookup)
        else grants.get(owner_id)
    )
    if grant is None:
        return False
    return grant.allows(switch)


def compute_match_reasons(
    photos: Sequence[Photo],
    query_text: str,
    user: User,
    *,
    grants: Mapping[int, LibraryGrant] | LibraryViewLookup | None = None,
) -> dict[str, list[str]]:
    """Return ``{str(photo.pk): [reason, ...]}`` for eligible photos matching ``query_text``."""
    terms = _extract_terms(query_text)
    if not photos or not terms:
        return {}

    private_open = private_door_open()
    eligible = [p for p in photos if _is_eligible(p, user, private_open)]
    if not eligible:
        return {}

    photo_ids: list[UUID] = [p.pk for p in eligible]
    owner_by_id: dict[UUID, int] = {p.pk: p.owner_id for p in eligible}
    reasons_by_id: dict[UUID, set[str]] = defaultdict(set)

    # 1. Filename (basename only, matching build_filename_q semantics)
    for pk, path, town in Photo.objects.filter(pk__in=photo_ids).values_list(
        "pk", "main_file__path", "town"
    ):
        if _grant_allows(owner_by_id[pk], user, grants, "location") and _contains_any(
            town, terms
        ):
            reasons_by_id[pk].add("location")
        if not path:
            continue
        basename = os.path.basename(str(path).replace("\\", "/"))
        if _contains_any(basename, terms):
            reasons_by_id[pk].add("filename")

    # 2. OCR text
    for pk, ocr_text in PhotoOcr.objects.filter(photo_id__in=photo_ids).values_list(
        "photo_id", "text"
    ):
        if _contains_any(ocr_text, terms):
            reasons_by_id[pk].add("ocr")

    # 3. Named people (non-deleted faces, respecting sharing grant)
    person_matched_terms: dict[UUID, set[str]] = defaultdict(set)
    for pk, person_name in Face.objects.filter(
        photo_id__in=photo_ids,
        deleted=False,
        person__isnull=False,
    ).values_list("photo_id", "person__name"):
        if not person_name or str(person_name).strip().lower() == "unknown":
            continue
        if not _grant_allows(owner_by_id[pk], user, grants, "people"):
            continue
        folded_name = fold(str(person_name))
        for term in terms:
            if term in folded_name:
                reasons_by_id[pk].add("person")
                person_matched_terms[pk].add(term)

    # 4. Location (PhotoSearch.search_location + requester's UserPlace)
    search_captions_by_id: dict[UUID, str] = {}
    for pk, search_location, search_captions in PhotoSearch.objects.filter(
        photo_id__in=photo_ids
    ).values_list("photo_id", "search_location", "search_captions"):
        if search_captions:
            search_captions_by_id[pk] = str(search_captions)
        if _grant_allows(owner_by_id[pk], user, grants, "location") and _contains_any(
            search_location, terms
        ):
            reasons_by_id[pk].add("location")

    for pk, place_name in UserPlace.photos.through.objects.filter(
        photo_id__in=photo_ids,
        userplace__owner=user,
    ).values_list("photo_id", "userplace__name"):
        if _contains_any(place_name, terms):
            reasons_by_id[pk].add("location")

    # 5. Captions (PhotoCaption JSON + search_captions fallback)
    caption_rows_seen: set[UUID] = set()
    for pk, captions_json in PhotoCaption.objects.filter(
        photo_id__in=photo_ids
    ).values_list("photo_id", "captions_json"):
        caption_rows_seen.add(pk)
        if not isinstance(captions_json, dict) or not _grant_allows(
            owner_by_id[pk], user, grants, "captions"
        ):
            continue
        parts: list[str] = []
        user_caption = captions_json.get("user_caption")
        if user_caption:
            parts.append(str(user_caption))
        im2txt = captions_json.get("im2txt")
        if im2txt:
            parts.append(str(im2txt))
        openclip_tags = (captions_json.get(OPENCLIP) or {}).get("tags") or []
        if openclip_tags:
            parts.append(" ".join(str(tag) for tag in openclip_tags))
        if _contains_any(" ".join(parts), terms):
            reasons_by_id[pk].add("caption")

    for pk, raw_captions in search_captions_by_id.items():
        if "caption" in reasons_by_id[pk]:
            continue
        if not _grant_allows(owner_by_id[pk], user, grants, "captions"):
            continue
        folded_captions = fold(raw_captions)
        # search_captions also concatenates person names; avoid double-attributing
        # a term that only matched a person name when no PhotoCaption row exists.
        unmatched_terms = [
            t for t in terms if t not in person_matched_terms.get(pk, ())
        ]
        if unmatched_terms and any(t in folded_captions for t in unmatched_terms):
            reasons_by_id[pk].add("caption")

    # 6. Requester's custom tags
    for pk, tag_name in Tag.photos.through.objects.filter(
        photo_id__in=photo_ids,
        tag__owner=user,
    ).values_list("photo_id", "tag__name"):
        if _contains_any(tag_name, terms):
            reasons_by_id[pk].add("tag")

    return {
        str(pk): [reason for reason in REASON_ORDER if reason in reasons]
        for pk, reasons in reasons_by_id.items()
        if reasons
    }


def attach_match_reasons(
    serialized_items: list[dict[str, Any]],
    reasons_by_id: Mapping[str, list[str]],
    *,
    grouped: bool = False,
) -> None:
    """Attach ``match_reasons`` in-place onto serialized search result dicts."""
    if not reasons_by_id:
        return
    if grouped:
        for group in serialized_items:
            items = group.get("items")
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict):
                    reasons = reasons_by_id.get(str(item.get("id", "")))
                    if reasons:
                        item["match_reasons"] = reasons
        return

    for item in serialized_items:
        if isinstance(item, dict):
            reasons = reasons_by_id.get(str(item.get("id", "")))
            if reasons:
                item["match_reasons"] = reasons
