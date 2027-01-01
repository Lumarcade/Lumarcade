"""Owner-scoped Windows library utilities."""
import datetime
from uuid import UUID

from django.db import transaction
from django.db.models import Case, F, Max, Min, Prefetch, Q, When, Window
from django.db.models.functions import Coalesce, ExtractDay, ExtractMonth, ExtractYear, Random, RowNumber, Trim
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.request_user import request_user
from api.metadata.photo_datetime import video_file_modified_time
from api.models import Photo
from api.models.album_user import AlbumUser
from api.models.duplicate import Duplicate
from api.models.face import Face
from api.models.person import Person
from api.models.photo import BlindBoxVisit
from api.models.photo_stack import PhotoStack
from api.models.stack_locks import lock_stacks
from api.photos import smart_pick
from api.models.scopes import private_door_open
from api.search.similarity import photo_embedding, search_ranked_embedding
from api.serializers.windows import (
    BlindBoxResponse,
    CleanupPage,
    KeepPick,
    PickGroup,
    PickResult,
    OcrDrawerPage,
    SimilarPage,
    VideoDateResult,
    YearCompareResponse,
)


class LibraryDoorOnly(BasePermission):
    """Keep ordinary library tools unavailable on the private door."""

    def has_permission(self, request, view):
        return not private_door_open()


def library_photos(request):
    photos = Photo.objects.owned_by(request_user(request)).filter(
        out_of_library=False, removed=False, in_trashcan=False, hidden=False
    )
    return photos.none() if private_door_open() else photos


class VideoDateRepairView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    def repair(self, request, write):
        candidates = library_photos(request).filter(video=True, exif_timestamp__isnull=True)
        result = {"available": 0, "updated": 0, "skipped": 0}
        pending = []

        def flush():
            if not pending:
                return
            with transaction.atomic():
                for pk, date in pending:
                    updated = candidates.filter(pk=pk).update(
                        exif_timestamp=date.local_time,
                        exif_timestamp_offset=date.utc_offset,
                        exif_timestamp_source=None,
                    )
                    result["updated"] += updated
                    result["skipped"] += 1 - updated
            pending.clear()

        for photo in candidates.select_related("main_file").iterator():
            date = video_file_modified_time(photo)
            if date is None:
                result["skipped"] += 1
                continue
            result["available"] += 1
            if write:
                pending.append((photo.pk, date))
                if len(pending) >= 500:
                    flush()
        flush()
        return Response(result)

    @extend_schema(responses=VideoDateResult)
    def get(self, request):
        return self.repair(request, False)

    @extend_schema(request=None, responses=VideoDateResult)
    def post(self, request):
        return self.repair(request, True)


class OcrDrawerView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    @extend_schema(responses=OcrDrawerPage)
    def get(self, request):
        photos = library_photos(request)
        kind = request.query_params.get("kind")
        if kind == "screenshots":
            photos = photos.filter(is_screenshot=True)
        elif kind == "documents":
            photos = photos.filter(is_document=True)
        term = request.query_params.get("q", "").strip()[:200]
        if term:
            photos = photos.filter(ocr__text__icontains=term)
        else:
            photos = (
                photos.exclude(ocr__text__isnull=True)
                .exclude(ocr__text="")
                .filter(ocr__text__regex=r"\S")
            )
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


class SimilarWindowsView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    @extend_schema(responses=SimilarPage)
    def get(self, request, image_hash):
        photos = library_photos(request)
        reference = get_object_or_404(photos, image_hash=image_hash)
        embedding = photo_embedding(reference)
        if embedding is None:
            return Response({"status": "no_vector", "items": []})
        ranked = search_ranked_embedding(request_user(request).id, embedding, 240, 0.2)
        eligible = dict(
            photos.exclude(pk=reference.pk)
            .filter(image_hash__in=[key for key, _ in ranked])
            .values_list("image_hash", "exif_timestamp")
        )
        items = [
            {"image_hash": key, "date": eligible[key], "score": score}
            for key, score in ranked
            if key in eligible
        ][:36]
        return Response({"status": "ok" if items else "empty", "items": items})


class SmartPickView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    def candidates(self, request, data, lock=False):
        user = request_user(request)
        if data["kind"] == "burst":
            groups = PhotoStack.objects.owned_by(user).filter(stack_type="burst")
            relation = "stacks"
        else:
            groups = Duplicate.objects.owned_by(user).filter(review_status=Duplicate.ReviewStatus.PENDING)
            relation = "duplicates"
        group = get_object_or_404(groups, pk=data["group"])
        if lock:
            lock_stacks(
                PhotoStack.objects.filter(photos__in=group.photos.all()),
                group.photos.all(),
                groups=groups.filter(pk=group.pk) if relation == "duplicates" else None,
            )
            group = get_object_or_404(groups, pk=group.pk)
        live = library_photos(request).filter(**{relation: group}, video=False)
        # Resolve operates on the whole live group. Never expand a partial review.
        if group.photos.filter(in_trashcan=False).exclude(pk__in=live.values("pk")).exists():
            return group, live.none()
        return group, live.order_by("pk")

    @extend_schema(parameters=[PickGroup], responses=PickResult)
    def get(self, request):
        params = PickGroup(data=request.query_params)
        params.is_valid(raise_exception=True)
        _, photos = self.candidates(request, params.validated_data)
        faces = Face.objects.filter(deleted=False).only("photo_id", "image", "sharpness")
        rows = list(photos.select_related("thumbnail").prefetch_related(Prefetch("faces", queryset=faces)))
        if len(rows) < 2:
            return Response(status=204)
        return Response(smart_pick.recommend(rows))

    @extend_schema(request=KeepPick, responses={204: None})
    @transaction.atomic
    def post(self, request):
        from api.models.duplicate import _counted_on, _refresh_counts
        from api.models.photo import trash_photos

        params = KeepPick(data=request.data)
        params.is_valid(raise_exception=True)
        data = params.validated_data
        group, photos = self.candidates(request, data, lock=True)
        members = {photo.pk: photo for photo in photos}
        if list(members) != data["members"] or data["best"] not in members:
            return Response(status=409)
        best = members[data["best"]]
        if isinstance(group, Duplicate):
            group.resolve(best, trash_others=True)
        else:
            group.primary_photo = best
            group.save(update_fields=["primary_photo", "updated_at"])
            others = photos.exclude(pk=best.pk)
            counted = _counted_on(others)
            trash_photos(others)
            _refresh_counts(counted)
        return Response(status=204)


def blurry_page(photos, cursor):
    if cursor:
        try:
            photos = photos.filter(pk__gt=UUID(cursor))
        except ValueError:
            return Response(status=400)
    rows = list(photos.filter(video=False).select_related("thumbnail").order_by("pk")[:101])
    items = []
    for photo in rows[:100]:
        value = smart_pick.sharpness(photo)
        # Conservative candidate threshold on the normalized 112px preview.
        if value is not None and value < 80:
            items.append({"image_hash": photo.image_hash, "video": False})
    return Response({"items": items, "next_cursor": rows[99].pk if len(rows) > 100 else None})


class CleanupWindowsView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    @extend_schema(responses=CleanupPage)
    def get(self, request):
        photos = library_photos(request)
        pool = request.query_params.get("pool", "recent")
        if pool == "blurry":
            return blurry_page(photos, request.query_params.get("cursor"))
        if pool == "duplicates":
            photos = photos.filter(
                duplicates__owner=request_user(request),
                duplicates__review_status=Duplicate.ReviewStatus.PENDING,
            ).distinct()
        elif pool == "unrated":
            photos = photos.filter(rating__lt=request_user(request).favorite_min_rating)
        rows = photos.order_by("-added_on", "pk").values("image_hash", "video")[:100]
        return Response({"items": list(rows)})


def _parse_excluded_hashes(request) -> list[str]:
    raw_values = request.query_params.getlist("exclude")
    excluded: list[str] = []
    for raw in raw_values:
        for part in raw.split(","):
            token = part.strip()
            if token:
                excluded.append(token)
    return excluded


class BlindBoxWindowsView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    @extend_schema(responses=BlindBoxResponse)
    def get(self, request):
        return self.draw(request, persist=False)

    @extend_schema(request=None, responses=BlindBoxResponse)
    @transaction.atomic
    def post(self, request):
        return self.draw(request, persist=True)

    def draw(self, request, *, persist):
        user = request_user(request)
        library = library_photos(request).annotate(
            taken=Coalesce("exif_timestamp", "timestamp", "file_modified")
        )
        if not library.exists():
            return Response({"item": None, "remaining": 0})

        visits = BlindBoxVisit.objects.filter(owner=user)
        if persist and request.query_params.get("restart") == "1":
            visits.filter(current_round=True).update(current_round=False)
        excluded = _parse_excluded_hashes(request)
        photos = library.exclude(image_hash__in=excluded).exclude(
            pk__in=visits.filter(current_round=True).values("photo_id")
        )
        remaining = photos.count()
        if not remaining:
            if persist:
                return Response({"item": None, "remaining": 0, "exhausted": True})
            return Response({"item": None, "remaining": 0})

        recent_ids = list(
            visits.filter(photo__in=library).order_by("-drawn_at").values_list("photo_id", flat=True)[:12]
        )
        recent = library.filter(Q(pk__in=recent_ids) | Q(image_hash__in=excluded[-12:]))
        batch = Q(stacks__in=recent.values("stacks").filter(stacks__isnull=False))
        years = set()
        last_year = None
        for pk, taken in recent.values_list("pk", "taken"):
            if recent_ids and pk == recent_ids[0] and taken:
                last_year = taken.year
            if taken:
                years.add(taken.year)
                delta = datetime.timedelta(minutes=30)
                batch |= Q(taken__range=(taken - delta, taken + delta))

        # Rank within each year first so a large import cannot dominate the draw.
        fav_min = user.favorite_min_rating
        in_album = AlbumUser.objects.filter(owner=user, photos__isnull=False).values("photos__pk")
        recency = Case(
            When(pk__in=recent_ids[:1], then=2),
            When(pk__in=recent_ids, then=1),
            default=0,
        )
        same_batch = Case(When(pk__in=library.filter(batch).values("pk"), then=1), default=0)
        same_year = Case(
            When(draw_year=last_year, then=2),
            When(draw_year__in=years, then=1),
            default=0,
        )
        familiar = Case(
            When(Q(rating__lt=fav_min) & ~Q(pk__in=in_album), then=0),
            When(Q(rating__lt=fav_min) | ~Q(pk__in=in_album), then=1),
            default=2,
        )
        order = [recency, same_batch, same_year, familiar, Random()]
        chosen = (
            photos.annotate(draw_year=ExtractYear("taken"))
            .annotate(slot=Window(RowNumber(), partition_by=[F("draw_year")], order_by=order))
            .filter(slot=1)
            .order_by(*order)
            .values("pk", "image_hash", "video", "taken", "town", "rating")
            .first()
        )
        if not chosen:
            return Response({"item": None, "remaining": 0})
        if persist:
            BlindBoxVisit.objects.update_or_create(
                owner=user, photo_id=chosen["pk"], defaults={"current_round": True}
            )
            remaining -= 1
        return Response(
            {
                "item": {
                    "id": str(chosen["pk"]),
                    "image_hash": chosen["image_hash"],
                    "video": bool(chosen["video"]),
                    "taken": chosen["taken"],
                    "place": chosen["town"] or "",
                    "favorite": (chosen["rating"] or 0) >= fav_min,
                },
                "remaining": remaining,
            }
        )


def _season_for_month(month: int) -> str:
    if 3 <= month <= 5:
        return "spring"
    if 6 <= month <= 8:
        return "summer"
    if 9 <= month <= 11:
        return "autumn"
    return "winter"


def _calendar_distance(month: int, day: int, today: datetime.date) -> int:
    best = 366
    for year in (today.year - 1, today.year, today.year + 1):
        try:
            candidate = datetime.date(year, month, day)
        except ValueError:
            candidate = datetime.date(year, month, 28)
        best = min(best, abs((candidate - today).days))
    return best


def _serialize_compare_photo(row: dict) -> dict:
    return {
        "id": str(row["pk"]),
        "image_hash": row["image_hash"],
        "video": bool(row["video"]),
        "taken": row["taken"],
        "year": row["taken"].year,
        "place": (row.get("town") or "").strip(),
    }


def _pairs_from_group(rows: list[dict], reason: str, label: str) -> list[dict]:
    by_year: dict[int, dict] = {}
    for row in rows:
        taken = row["taken"]
        year = taken.year
        rank = (-(int(row.get("rating") or 0)), 1 if row["video"] else 0, taken, row["pk"])
        existing = by_year.get(year)
        if existing is None or rank < existing[0]:
            by_year[year] = (rank, row)

    if len(by_year) < 2:
        return []

    years = sorted(by_year.keys(), reverse=True)
    pairs: list[dict] = []
    for idx, after_year in enumerate(years):
        after_row = by_year[after_year][1]
        for before_year in years[idx + 1 :]:
            before_row = by_year[before_year][1]
            pairs.append(
                {
                    "pair_key": f"{before_row['image_hash']}:{after_row['image_hash']}",
                    "reason": reason,
                    "label": label,
                    "year_gap": after_year - before_year,
                    "before": _serialize_compare_photo(before_row),
                    "after": _serialize_compare_photo(after_row),
                }
            )
    pairs.sort(key=lambda item: (item["after"]["year"], item["year_gap"]), reverse=True)
    return pairs[:6]


def _representatives(query, groups, *, face=False):
    """Only multi-year groups compete for the bounded pool, one row per year."""
    prefix = "photo__" if face else ""
    year = ExtractYear("taken")
    keys = [F(key) for key in groups]
    return (
        query.annotate(
            first_year=Window(Min(year), partition_by=keys),
            last_year=Window(Max(year), partition_by=keys),
            slot=Window(
                RowNumber(),
                partition_by=[*keys, year],
                order_by=[
                    F(prefix + "rating").desc(nulls_last=True),
                    F(prefix + "video").asc(),
                    F("taken").asc(),
                    F(prefix + "pk").asc(),
                ],
            ),
        )
        .filter(slot=1, first_year__lt=F("last_year"))
        .order_by(*groups, "-taken", "pk")
    )


def _date_pairs(dated, *, include_day: bool = True, include_season: bool = True) -> list[dict]:
    fields = ("pk", "image_hash", "video", "taken", "town", "rating")
    dated = dated.annotate(calendar_month=ExtractMonth("taken"), calendar_day=ExtractDay("taken"))
    today = datetime.date.today()
    out: list[dict] = []

    if include_day:
        rows = _representatives(dated, ["calendar_month", "calendar_day"]).values(*fields)[:1500]
        by_day: dict[tuple[int, int], list[dict]] = {}
        for row in rows:
            taken = row["taken"]
            by_day.setdefault((taken.month, taken.day), []).append(row)
        for month, day in sorted(by_day.keys(), key=lambda md: (_calendar_distance(md[0], md[1], today), md)):
            out.extend(_pairs_from_group(by_day[(month, day)], "same_day", f"{month:02d}-{day:02d}"))

    if include_season:
        current_season = _season_for_month(today.month)
        seasonal = dated.annotate(
            quarter=Case(
                When(calendar_month__range=(3, 5), then=1),
                When(calendar_month__range=(6, 8), then=2),
                When(calendar_month__range=(9, 11), then=3),
                default=0,
            )
        )
        rows = _representatives(seasonal, ["quarter"]).values(*fields)[:1500]
        by_season: dict[str, list[dict]] = {}
        for row in rows:
            season = _season_for_month(row["taken"].month)
            by_season.setdefault(season, []).append(row)
        for season in sorted(by_season.keys(), key=lambda s_name: (0 if s_name == current_season else 1, s_name)):
            out.extend(_pairs_from_group(by_season[season], "same_season", season))

    return out


def _person_pairs(dated) -> list[dict]:
    faces = (
        Face.objects.filter(
            photo__in=dated,
            deleted=False,
            person__isnull=False,
            person__kind=Person.KIND_USER,
            person__hidden=False,
        )
        .annotate(taken=Coalesce("photo__exif_timestamp", "photo__timestamp", "photo__file_modified"))
        .filter(taken__isnull=False)
    )
    face_rows = _representatives(faces, ["person_id"], face=True).values(
        "person_id",
        "person__name",
        "photo_id",
        "photo__image_hash",
        "photo__video",
        "taken",
        "photo__town",
        "photo__rating",
    )[:1500]
    grouped: dict[int, tuple[str, list[dict]]] = {}
    for row in face_rows:
        person_name = (row["person__name"] or "").strip()
        normalized = {
            "pk": row["photo_id"],
            "image_hash": row["photo__image_hash"],
            "video": row["photo__video"],
            "taken": row["taken"],
            "town": row["photo__town"],
            "rating": row["photo__rating"],
        }
        grouped.setdefault(row["person_id"], (person_name, []))[1].append(normalized)

    out: list[dict] = []
    for _, (person_name, group_rows) in sorted(grouped.items(), key=lambda item: (-len(item[1][1]), item[1][0])):
        out.extend(_pairs_from_group(group_rows, "same_person", person_name))
    return out


def _place_pairs(dated) -> list[dict]:
    places = dated.annotate(place_key=Trim("town")).exclude(town__isnull=True).exclude(place_key="")
    rows = _representatives(places, ["place_key"]).values(
        "pk", "image_hash", "video", "taken", "town", "rating"
    )[:1500]
    grouped: dict[str, list[dict]] = {}
    for row in rows:
        place = (row["town"] or "").strip()
        if place:
            grouped.setdefault(place, []).append(row)

    out: list[dict] = []
    for place, group_rows in sorted(grouped.items(), key=lambda item: (-len(item[1]), item[0])):
        out.extend(_pairs_from_group(group_rows, "same_place", place))
    return out


class YearCompareWindowsView(APIView):
    permission_classes = (IsAuthenticated, LibraryDoorOnly)

    @extend_schema(responses=YearCompareResponse)
    def get(self, request):
        mode = request.query_params.get("mode", "auto")
        if mode not in {"auto", "date", "person", "place"}:
            mode = "auto"

        dated = (
            library_photos(request)
            .annotate(taken=Coalesce("exif_timestamp", "timestamp", "file_modified"))
            .filter(taken__isnull=False)
        )
        if not dated.exists():
            return Response({"pair": None, "remaining": 0})

        if mode == "date":
            candidates = _date_pairs(dated, include_day=True, include_season=True)
        elif mode == "person":
            candidates = _person_pairs(dated)
        elif mode == "place":
            candidates = _place_pairs(dated)
        else:
            candidates = (
                _date_pairs(dated, include_day=True, include_season=False)
                + _person_pairs(dated)
                + _place_pairs(dated)
                + _date_pairs(dated, include_day=False, include_season=True)
            )

        excluded = set(_parse_excluded_hashes(request))
        seen_keys: set[str] = set()
        available: list[dict] = []
        for pair in candidates:
            key = pair["pair_key"]
            if key in seen_keys or key in excluded:
                continue
            seen_keys.add(key)
            available.append(pair)

        if not available:
            return Response({"pair": None, "remaining": 0})

        return Response({"pair": available[0], "remaining": len(available) - 1})
