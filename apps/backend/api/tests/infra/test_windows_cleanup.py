from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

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
