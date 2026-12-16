from __future__ import annotations

from unittest.mock import patch

from rest_framework.test import APITestCase

from api.models import File
from api.tests.utils import create_test_photo, create_test_user


class FilenameSearchTest(APITestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client.force_authenticate(user=self.user)

        self.photo_match = create_test_photo(owner=self.user)
        file_match = File.create(
            "/library/2026/SummerTrip/IMG_9876_Sunset.JPG",
            f"hash_match_{self.photo_match.image_hash}"[:64],
            File.IMAGE,
        )
        self.photo_match.main_file = file_match
        self.photo_match.save(update_fields=["main_file"])

        # Parent folder contains "Sunset", basename does not: must NOT match.
        self.photo_dir_only = create_test_photo(owner=self.user)
        file_dir = File.create(
            "/library/2026/Sunset/DSC_0001.jpg",
            f"hash_dir_{self.photo_dir_only.image_hash}"[:64],
            File.IMAGE,
        )
        self.photo_dir_only.main_file = file_dir
        self.photo_dir_only.save(update_fields=["main_file"])

        self.other_photo = create_test_photo(owner=self.other)
        file_other = File.create(
            "/library/other/IMG_9876_Sunset.JPG",
            f"hash_other_{self.other_photo.image_hash}"[:64],
            File.IMAGE,
        )
        self.other_photo.main_file = file_other
        self.other_photo.save(update_fields=["main_file"])

    def test_grouped_search_matches_filename_partial_case_insensitive(self) -> None:
        self.user.semantic_search_topk = 0
        self.user.save(update_fields=["semantic_search_topk"])

        response = self.client.get("/api/photos/searchlist/", {"search": "9876_sun"})
        self.assertEqual(response.status_code, 200, response.content)
        ids = [
            item["id"]
            for group in response.json()["results"]
            for item in group["items"]
        ]
        self.assertEqual(ids, [str(self.photo_match.pk)])

    def test_ranked_search_matches_filename_and_excludes_parent_dir(self) -> None:
        self.user.semantic_search_topk = 10
        self.user.save(update_fields=["semantic_search_topk"])

        with patch("api.search.ranked.calculate_query_embeddings", return_value=([], 0)):
            response = self.client.get("/api/photos/searchlist/", {"search": "sunset"})
        self.assertEqual(response.status_code, 200, response.content)
        ids = [item["id"] for item in response.json()["results"]]
        self.assertEqual(ids, [str(self.photo_match.pk)])
