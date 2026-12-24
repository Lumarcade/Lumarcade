import datetime
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from api.models.album_user import AlbumUser
from api.models.duplicate import Duplicate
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

    def test_private_door_blocks_library_blind_box(self):
        with patch("api.views.windows_library.private_door_open", return_value=True):
            response = self.client.get("/api/windows/blind-box/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"item": None, "remaining": 0})
