from __future__ import annotations

from unittest.mock import patch

from rest_framework.test import APITestCase

from api.models import File, Photo
from api.models.photo_search import PhotoSearch, fold
from api.tests.utils import create_test_photo, create_test_user


def _attach_file(photo: Photo, path: str) -> None:
    file_obj = File.create(
        path,
        f"hash_{photo.pk}_{path}"[:64],
        File.IMAGE,
    )
    photo.main_file = file_obj
    photo.save(update_fields=["main_file"])


class FilenameSearchTest(APITestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client.force_authenticate(user=self.user)

        # 1. Case-insensitive English filename
        self.photo_case = create_test_photo(owner=self.user)
        _attach_file(self.photo_case, "/library/2026/SummerTrip/IMG_9876_Sunset.JPG")

        # 2. Chinese filename
        self.photo_zh = create_test_photo(owner=self.user)
        _attach_file(self.photo_zh, "/library/2026/旅行/海边日落_01.jpg")

        # 3. Filenames with spaces (English + Chinese)
        self.photo_space_en = create_test_photo(owner=self.user)
        _attach_file(self.photo_space_en, "/library/2026/Events/Summer Trip 2026.jpg")

        self.photo_space_zh = create_test_photo(owner=self.user)
        _attach_file(self.photo_space_zh, "/library/2026/Events/夏日 旅行 01.jpg")

        # 4. Same basename in two different directories
        self.photo_dup_a = create_test_photo(owner=self.user)
        _attach_file(self.photo_dup_a, "/library/2025/FolderA/report_final.jpg")

        self.photo_dup_b = create_test_photo(owner=self.user)
        _attach_file(self.photo_dup_b, "/library/2026/FolderB/report_final.jpg")

        # 5. Keyword only in parent directory (no caption/location/OCR)
        self.photo_dir_only = create_test_photo(owner=self.user)
        _attach_file(self.photo_dir_only, "/library/2026/UniqueParentOnly/DSC_0001.jpg")

        # 6. Matches BOTH filename and caption/search_folded (must deduplicate)
        self.photo_both = create_test_photo(owner=self.user)
        _attach_file(self.photo_both, "/library/2026/Both/Sunset_Beach.jpg")
        PhotoSearch.objects.update_or_create(
            photo=self.photo_both,
            defaults={
                "search_captions": "Golden sunset at the beach",
                "search_location": "",
                "search_folded": fold("Golden sunset at the beach"),
            },
        )

        # 7. Another user's photo (must stay isolated)
        self.other_photo = create_test_photo(owner=self.other)
        _attach_file(self.other_photo, "/library/other/IMG_9876_Sunset.JPG")

    def _grouped_ids(self, query: str) -> list[str]:
        self.user.semantic_search_topk = 0
        self.user.save(update_fields=["semantic_search_topk"])
        response = self.client.get("/api/photos/searchlist/", {"search": query})
        self.assertEqual(response.status_code, 200, response.content)
        return [
            item["id"]
            for group in response.json()["results"]
            for item in group["items"]
        ]

    def _ranked_ids(self, query: str) -> list[str]:
        self.user.semantic_search_topk = 10
        self.user.save(update_fields=["semantic_search_topk"])
        with patch("api.search.ranked.calculate_query_embeddings", return_value=([], 0)):
            response = self.client.get("/api/photos/searchlist/", {"search": query})
        self.assertEqual(response.status_code, 200, response.content)
        return [item["id"] for item in response.json()["results"]]

    def test_grouped_search_covers_case_chinese_spaces_duplicates_and_parent_exclusion(
        self,
    ) -> None:
        # Partial case-insensitive
        self.assertEqual(self._grouped_ids("9876_sun"), [str(self.photo_case.pk)])
        # Chinese filename
        self.assertEqual(self._grouped_ids("海边日落"), [str(self.photo_zh.pk)])
        # Quoted phrase with spaces (English + Chinese)
        self.assertEqual(
            self._grouped_ids('"Summer Trip"'), [str(self.photo_space_en.pk)]
        )
        self.assertEqual(self._grouped_ids('"夏日 旅行"'), [str(self.photo_space_zh.pk)])
        # Same basename in different directories: both returned, distinct
        dup_ids = self._grouped_ids("report_final")
        self.assertEqual(len(dup_ids), 2)
        self.assertEqual(
            set(dup_ids), {str(self.photo_dup_a.pk), str(self.photo_dup_b.pk)}
        )
        # Parent-directory-only keyword must NOT match
        self.assertEqual(self._grouped_ids("UniqueParentOnly"), [])
        # Multi-word & filename+caption overlap: deduplicated
        both_ids = self._grouped_ids("sunset beach")
        self.assertEqual(both_ids, [str(self.photo_both.pk)])
        self.assertEqual(len(both_ids), len(set(both_ids)))

    def test_ranked_search_covers_case_chinese_spaces_duplicates_and_parent_exclusion(
        self,
    ) -> None:
        self.assertEqual(self._ranked_ids("9876_sun"), [str(self.photo_case.pk)])
        self.assertEqual(self._ranked_ids("海边日落"), [str(self.photo_zh.pk)])
        self.assertEqual(
            self._ranked_ids('"Summer Trip"'), [str(self.photo_space_en.pk)]
        )
        self._ranked_ids('"夏日 旅行"')
        self.assertEqual(self._ranked_ids('"夏日 旅行"'), [str(self.photo_space_zh.pk)])
        dup_ids = self._ranked_ids("report_final")
        self.assertEqual(len(dup_ids), 2)
        self.assertEqual(
            set(dup_ids), {str(self.photo_dup_a.pk), str(self.photo_dup_b.pk)}
        )
        self.assertEqual(self._ranked_ids("UniqueParentOnly"), [])
        both_ids = self._ranked_ids("sunset beach")
        self.assertEqual(both_ids, [str(self.photo_both.pk)])
        self.assertEqual(len(both_ids), len(set(both_ids)))
