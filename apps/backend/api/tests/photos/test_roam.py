"""``GET /api/photos/roam/`` (1.6.0.77): five at random, and the next five are new ones."""

from django.test import TestCase
from rest_framework.test import APIClient

from api.tests.utils import create_test_photo, create_test_user


class RoamTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def roam(self, params: dict[str, object] | None = None) -> list[dict]:
        response = self.client.get("/api/photos/roam/", params or {})
        self.assertEqual(200, response.status_code, response.content[:200])
        return response.json()

    def test_it_draws_five_by_default(self):
        for _ in range(8):
            create_test_photo(owner=self.user)

        self.assertEqual(5, len(self.roam()))

    def test_a_bigger_count_is_clamped_to_the_library(self):
        for _ in range(3):
            create_test_photo(owner=self.user)

        self.assertEqual(3, len(self.roam({"count": 20})))

    def test_videos_only_draws_only_videos(self):
        video = create_test_photo(owner=self.user, video=True)
        create_test_photo(owner=self.user)

        drawn = self.roam({"videos_only": "true", "count": 20})

        self.assertEqual([str(video.pk)], [row["id"] for row in drawn])

    def test_excluded_ids_do_not_come_back(self):
        photos = [create_test_photo(owner=self.user) for _ in range(4)]
        excluded = [str(photo.pk) for photo in photos[:3]]

        drawn = self.roam({"count": 20, "exclude": excluded})

        self.assertEqual([str(photos[3].pk)], [row["id"] for row in drawn])

    def test_another_users_photos_are_not_drawn(self):
        create_test_photo(owner=create_test_user())

        self.assertEqual([], self.roam())

    def test_large_video_draw_limits_keys_and_respects_visibility(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from django.utils import timezone

        from api.models import Photo
        from api.models.thumbnail import Thumbnail

        rows = Photo.objects.bulk_create([
            Photo(owner=self.user, video=True, added_on=timezone.now(), image_hash=f"{i:064x}")
            for i in range(1024)
        ])
        Thumbnail.objects.bulk_create([Thumbnail(photo=p, aspect_ratio=1) for p in rows])
        create_test_photo(owner=self.user, hidden=True, video=True)
        create_test_photo(owner=self.user, in_trashcan=True, video=True)
        create_test_photo(owner=create_test_user(), video=True)
        with CaptureQueriesContext(connection) as queries:
            drawn = self.roam({"videos_only": "true", "count": 7})
        ids = {row["id"] for row in drawn}
        self.assertEqual(len(ids), 7)
        self.assertTrue(ids <= {str(p.pk) for p in rows})
        self.assertTrue(any("ORDER BY RAND()" in q["sql"] and "LIMIT 7" in q["sql"] for q in queries))
        Photo.objects.filter(owner=self.user, pk__in=[p.pk for p in rows]).update(hidden=True)
        self.assertEqual(self.roam({"videos_only": "true"}), [])

    def test_anonymous_is_refused(self):
        self.assertEqual(401, APIClient().get("/api/photos/roam/").status_code)

    def _create_oriented_videos(self):
        portrait_tall = create_test_photo(owner=self.user, video=True, aspect_ratio=0.5625)
        portrait_mid = create_test_photo(owner=self.user, video=True, aspect_ratio=0.75)
        landscape = create_test_photo(owner=self.user, video=True, aspect_ratio=1.777)
        square = create_test_photo(owner=self.user, video=True, aspect_ratio=1.0)
        return {
            "portrait_tall": str(portrait_tall.pk),
            "portrait_mid": str(portrait_mid.pk),
            "landscape": str(landscape.pk),
            "square": str(square.pk),
        }

    def test_orientation_portrait_filters_by_aspect_ratio(self):
        ids = self._create_oriented_videos()

        drawn = self.roam({"videos_only": "true", "orientation": "portrait", "count": 20})

        self.assertEqual(
            {ids["portrait_tall"], ids["portrait_mid"]},
            {row["id"] for row in drawn},
        )

    def test_orientation_landscape_includes_landscape_and_square(self):
        ids = self._create_oriented_videos()

        drawn = self.roam({"videos_only": "true", "orientation": "landscape", "count": 20})

        self.assertEqual(
            {ids["landscape"], ids["square"]},
            {row["id"] for row in drawn},
        )

    def test_orientation_all_and_default_return_all(self):
        ids = self._create_oriented_videos()
        expected = set(ids.values())

        drawn_all = self.roam({"videos_only": "true", "orientation": "all", "count": 20})
        drawn_default = self.roam({"videos_only": "true", "count": 20})

        self.assertEqual(expected, {row["id"] for row in drawn_all})
        self.assertEqual(expected, {row["id"] for row in drawn_default})

    def test_orientation_invalid_value_returns_400(self):
        response = self.client.get("/api/photos/roam/", {"orientation": "diagonal"})
        self.assertEqual(400, response.status_code)

    def test_cover_safe_prefers_landscape_stills_and_backfills_if_needed(self):
        portrait = create_test_photo(owner=self.user, video=False, aspect_ratio=0.5625)
        video = create_test_photo(owner=self.user, video=True, aspect_ratio=1.777)
        landscape = create_test_photo(owner=self.user, video=False, aspect_ratio=1.5)

        drawn_one = self.roam({"cover_safe": "true", "count": 1})
        self.assertEqual([str(landscape.pk)], [row["id"] for row in drawn_one])

        drawn_all = self.roam({"cover_safe": "true", "count": 5})
        self.assertEqual(
            {str(landscape.pk), str(portrait.pk), str(video.pk)},
            {row["id"] for row in drawn_all},
        )
