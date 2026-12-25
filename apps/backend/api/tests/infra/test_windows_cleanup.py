import datetime
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from api.models.album_user import AlbumUser
from api.models.duplicate import Duplicate
from api.models.face import Face
from api.models.person import Person
from api.models.photo import BlindBoxVisit, Photo
from api.search.semantic import OPENCLIP
from api.tests.utils import create_test_photo, create_test_user


class WindowsCleanupTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.ref = create_test_photo(owner=self.user, clip_embeddings=[1.0, 0.0], clip_embeddings_model=OPENCLIP)
        self.match = create_test_photo(owner=self.user)
        self.private = create_test_photo(owner=self.user, out_of_library=True)
        self.trash = create_test_photo(owner=self.user, in_trashcan=True)
        self.other = create_test_photo(owner=create_test_user())

    def similar(self, photo):
        return self.client.get(f"/api/windows/photos/{photo.image_hash}/similar/")

    @patch("api.views.windows_library.search_ranked_embedding")
    def test_scoped_ranked_results(self, search):
        search.return_value = [(p.image_hash, 0.8) for p in (self.ref, self.private, self.trash, self.other, self.match)]
        response = self.similar(self.ref)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([i["image_hash"] for i in response.json()["items"]], [self.match.image_hash])
        self.assertEqual(self.similar(self.private).status_code, 404)
        self.assertEqual(self.similar(self.other).status_code, 404)

    def test_no_vector(self):
        self.assertEqual(self.similar(self.match).json(), {"status": "no_vector", "items": []})

    def test_cleanup_scope(self):
        response = self.client.get("/api/windows/cleanup/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual({i["image_hash"] for i in response.json()["items"]}, {self.ref.image_hash, self.match.image_hash})

    def test_non_favorite_pool(self):
        self.match.rating = self.user.favorite_min_rating
        self.match.save(update_fields=["rating"])
        response = self.client.get("/api/windows/cleanup/", {"pool": "unrated"})
        self.assertEqual([i["image_hash"] for i in response.json()["items"]], [self.ref.image_hash])

    @patch("api.views.windows_library.search_ranked_embedding", return_value=[])
    def test_no_index_or_matches(self, search):
        self.assertEqual(self.similar(self.ref).json(), {"status": "empty", "items": []})

    def test_duplicate_pool_is_pending_and_public(self):
        group = Duplicate.objects.create(owner=self.user)
        group.photos.add(self.ref, self.private, self.trash)
        dismissed = Duplicate.objects.create(owner=self.user, review_status=Duplicate.ReviewStatus.DISMISSED)
        dismissed.photos.add(self.match)
        response = self.client.get("/api/windows/cleanup/", {"pool": "duplicates"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual([i["image_hash"] for i in response.json()["items"]], [self.ref.image_hash])


class BlindBoxWindowsTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.other = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.old_unseen = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2020, 1, 1, 10, 0, tzinfo=datetime.UTC),
            rating=0,
        )
        type(self.old_unseen).objects.filter(pk=self.old_unseen.pk).update(town="Hangzhou")
        self.favorite_photo = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2021, 5, 1, 10, 0, tzinfo=datetime.UTC),
            rating=self.user.favorite_min_rating,
        )
        self.in_album_photo = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2022, 6, 1, 10, 0, tzinfo=datetime.UTC),
            rating=0,
        )
        album = AlbumUser.objects.create(title="Trip", owner=self.user)
        album.photos.add(self.in_album_photo)

        self.private = create_test_photo(owner=self.user, out_of_library=True)
        self.trash = create_test_photo(owner=self.user, in_trashcan=True)
        self.hidden = create_test_photo(owner=self.user, hidden=True)
        self.removed = create_test_photo(owner=self.user, removed=True)
        self.other_photo = create_test_photo(owner=self.other)

    def test_requires_authentication(self):
        anon = APIClient()
        response = anon.get("/api/windows/blind-box/")
        self.assertIn(response.status_code, (401, 403))

    def test_priority_and_exclusion(self):
        first = self.client.get("/api/windows/blind-box/")
        self.assertEqual(first.status_code, 200)
        data = first.json()
        self.assertEqual(data["remaining"], 3)
        self.assertEqual(data["item"]["image_hash"], self.old_unseen.image_hash)
        self.assertEqual(data["item"]["place"], "Hangzhou")
        self.assertFalse(data["item"]["favorite"])

        second = self.client.get("/api/windows/blind-box/", {"exclude": self.old_unseen.image_hash})
        self.assertEqual(second.status_code, 200)
        second_data = second.json()
        self.assertEqual(second_data["remaining"], 2)
        self.assertIn(
            second_data["item"]["image_hash"],
            {self.favorite_photo.image_hash, self.in_album_photo.image_hash},
        )

        exhausted = self.client.get(
            "/api/windows/blind-box/",
            {
                "exclude": ",".join(
                    [
                        self.old_unseen.image_hash,
                        self.favorite_photo.image_hash,
                        self.in_album_photo.image_hash,
                    ]
                )
            },
        )
        self.assertEqual(exhausted.status_code, 200)
        self.assertEqual(exhausted.json(), {"item": None, "remaining": 0})

    def test_round_survives_reopening_and_restart_avoids_last_draw(self):
        url = "/api/windows/blind-box/"
        seen = []
        for count in (2, 1, 0):
            client = APIClient()
            client.force_authenticate(self.user)
            data = client.post(url).json()
            self.assertEqual(data["remaining"], count)
            seen.append(data["item"]["image_hash"])
        self.assertEqual(set(seen), {
            self.old_unseen.image_hash, self.favorite_photo.image_hash, self.in_album_photo.image_hash
        })
        self.assertTrue(self.client.post(url).json()["exhausted"])
        with patch("api.views.windows_library.private_door_open", return_value=True):
            self.assertIsNone(self.client.post(url + "?restart=1").json()["item"])
        self.assertTrue(self.client.post(url).json()["exhausted"])
        restarted = self.client.post(url + "?restart=1").json()
        self.assertNotEqual(restarted["item"]["image_hash"], seen[-1])
        self.assertEqual(restarted["remaining"], 2)

    def test_large_history_and_year_diversity(self):
        url = "/api/windows/blind-box/"
        stamp = self.old_unseen.exif_timestamp
        rows = Photo.objects.bulk_create([
            Photo(owner=self.user, image_hash=f"batch-{i}", added_on=stamp, exif_timestamp=stamp)
            for i in range(550)
        ])
        BlindBoxVisit.objects.bulk_create([
            BlindBoxVisit(owner=self.user, photo=p) for p in rows[:501]
        ])
        later = create_test_photo(owner=self.user, exif_timestamp=stamp.replace(year=2025))
        data = self.client.post(url).json()
        self.assertEqual(data["remaining"], 52)
        self.assertEqual(data["item"]["image_hash"], later.image_hash)
        excluded = [p.image_hash for p in rows] + [self.old_unseen.image_hash]
        self.assertEqual(self.client.get(url, {"exclude": ",".join(excluded)}).json()["remaining"], 2)

    def test_same_year_spreads_capture_batches(self):
        stamp = self.old_unseen.exif_timestamp
        BlindBoxVisit.objects.create(owner=self.user, photo=self.old_unseen)
        create_test_photo(owner=self.user, exif_timestamp=stamp + datetime.timedelta(minutes=1))
        different = create_test_photo(owner=self.user, exif_timestamp=stamp + datetime.timedelta(days=2))
        excluded = f"{self.favorite_photo.image_hash},{self.in_album_photo.image_hash}"
        data = self.client.post(f"/api/windows/blind-box/?exclude={excluded}").json()
        self.assertEqual(data["item"]["image_hash"], different.image_hash)

    def test_private_door_blocks_library_blind_box(self):
        with patch("api.views.windows_library.private_door_open", return_value=True):
            response = self.client.get("/api/windows/blind-box/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"item": None, "remaining": 0})


class YearCompareWindowsTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.other = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(self.user)

        self.day_2020 = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2020, 5, 10, 9, 0, tzinfo=datetime.UTC),
        )
        self.day_2024 = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2024, 5, 10, 18, 0, tzinfo=datetime.UTC),
        )
        self.season_2021 = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2021, 10, 2, 12, 0, tzinfo=datetime.UTC),
        )
        self.season_2023 = create_test_photo(
            owner=self.user,
            exif_timestamp=datetime.datetime(2023, 11, 15, 12, 0, tzinfo=datetime.UTC),
        )
        type(self.season_2021).objects.filter(pk=self.season_2021.pk).update(town="Kyoto")
        type(self.season_2023).objects.filter(pk=self.season_2023.pk).update(town="Kyoto")

        self.person = Person.objects.create(name="Alice", kind=Person.KIND_USER, cluster_owner=self.user)
        Face.objects.create(
            photo=self.day_2020,
            person=self.person,
            location_top=0,
            location_bottom=10,
            location_left=0,
            location_right=10,
            encoding="[]",
        )
        Face.objects.create(
            photo=self.season_2023,
            person=self.person,
            location_top=0,
            location_bottom=10,
            location_left=0,
            location_right=10,
            encoding="[]",
        )

        # Hidden person & deleted face should be ignored
        self.hidden_person = Person.objects.create(
            name="Hidden", kind=Person.KIND_USER, cluster_owner=self.user, hidden=True
        )
        Face.objects.create(
            photo=self.day_2024,
            person=self.hidden_person,
            location_top=0,
            location_bottom=10,
            location_left=0,
            location_right=10,
            encoding="[]",
        )

        # Out of scope photos
        self.private = create_test_photo(
            owner=self.user,
            out_of_library=True,
            exif_timestamp=datetime.datetime(2019, 5, 10, 9, 0, tzinfo=datetime.UTC),
        )
        self.trash = create_test_photo(
            owner=self.user,
            in_trashcan=True,
            exif_timestamp=datetime.datetime(2018, 5, 10, 9, 0, tzinfo=datetime.UTC),
        )
        self.other_photo = create_test_photo(
            owner=self.other,
            exif_timestamp=datetime.datetime(2019, 5, 10, 9, 0, tzinfo=datetime.UTC),
        )

    def test_requires_authentication(self):
        anon = APIClient()
        response = anon.get("/api/windows/year-compare/")
        self.assertIn(response.status_code, (401, 403))

    def test_date_mode_prefers_same_day_and_excludes_out_of_scope(self):
        response = self.client.get("/api/windows/year-compare/", {"mode": "date"})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIsNotNone(data["pair"])
        self.assertEqual(data["pair"]["reason"], "same_day")
        self.assertEqual(data["pair"]["label"], "05-10")
        self.assertEqual(data["pair"]["year_gap"], 4)
        self.assertEqual(data["pair"]["before"]["image_hash"], self.day_2020.image_hash)
        self.assertEqual(data["pair"]["after"]["image_hash"], self.day_2024.image_hash)

    def test_person_mode_matches_user_person(self):
        response = self.client.get("/api/windows/year-compare/", {"mode": "person"})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIsNotNone(data["pair"])
        self.assertEqual(data["pair"]["reason"], "same_person")
        self.assertEqual(data["pair"]["label"], "Alice")
        self.assertEqual(data["pair"]["year_gap"], 3)
        self.assertEqual(data["pair"]["before"]["image_hash"], self.day_2020.image_hash)
        self.assertEqual(data["pair"]["after"]["image_hash"], self.season_2023.image_hash)

    def test_place_mode_matches_town(self):
        response = self.client.get("/api/windows/year-compare/", {"mode": "place"})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIsNotNone(data["pair"])
        self.assertEqual(data["pair"]["reason"], "same_place")
        self.assertEqual(data["pair"]["label"], "Kyoto")
        self.assertEqual(data["pair"]["year_gap"], 2)

    def test_auto_mode_exclusion_and_exhaustion(self):
        seen: list[str] = []
        for _ in range(10):
            res = self.client.get("/api/windows/year-compare/", {"mode": "auto", "exclude": ",".join(seen)})
            self.assertEqual(res.status_code, 200)
            payload = res.json()
            if payload["pair"] is None:
                self.assertEqual(payload["remaining"], 0)
                break
            self.assertNotIn(payload["pair"]["pair_key"], seen)
            seen.append(payload["pair"]["pair_key"])
        else:
            self.fail("Expected auto mode to exhaust within 10 steps")
        self.assertGreaterEqual(len(seen), 3)

    def test_large_recent_batch_keeps_historical_same_day(self):
        recent = self.day_2024.exif_timestamp
        Photo.objects.filter(pk__in=[self.season_2021.pk, self.season_2023.pk]).update(in_trashcan=True)
        Photo.objects.bulk_create([
            Photo(owner=self.user, image_hash=f"recent-{i}", added_on=recent, exif_timestamp=recent, rating=4)
            for i in range(1499)
        ])
        for _ in range(2):
            data = self.client.get("/api/windows/year-compare/", {"mode": "date"}).json()
            self.assertEqual(data["pair"]["reason"], "same_day")
            self.assertEqual(data["pair"]["before"]["image_hash"], self.day_2020.image_hash)
            self.assertEqual(data["remaining"], 0)

    def test_remaining_excludes_current_and_previously_seen(self):
        url = "/api/windows/year-compare/"
        first = self.client.get(url, {"mode": "date"}).json()
        self.assertEqual(first["remaining"], 1)
        keys = [first["pair"]["pair_key"]]
        last = self.client.get(url, {"mode": "date", "exclude": keys}).json()
        self.assertIsNotNone(last["pair"])
        self.assertEqual(last["remaining"], 0)
        keys.append(last["pair"]["pair_key"])
        empty = self.client.get(url, {"mode": "date", "exclude": keys}).json()
        self.assertEqual(empty, {"pair": None, "remaining": 0})

    def test_private_door_blocks_year_compare(self):
        with patch("api.views.windows_library.private_door_open", return_value=True):
            response = self.client.get("/api/windows/year-compare/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"pair": None, "remaining": 0})
