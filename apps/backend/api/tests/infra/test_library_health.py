"""``GET /api/library-health/`` (1.6.0.64): the numbers the Library page acts on."""

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from api.models import Photo
from api.models.duplicate import Duplicate
from api.tests.utils import create_test_duplicate, create_test_photo, create_test_user


class LibraryHealthTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def health(self) -> dict:
        response = self.client.get("/api/library-health/")
        self.assertEqual(200, response.status_code, response.content[:200])
        return response.json()

    def test_an_empty_library_answers_zeroes(self):
        self.assertEqual(
            {
                "photos": 0,
                "videos": 0,
                "undated": 0,
                "unlocated": 0,
                "without_thumbnail": 0,
                "duplicates": 0,
                "trash": 0,
                "unnamed_people": 0,
                "duplicate_bytes": 0,
                "trash_bytes": 0,
            },
            self.health(),
        )

    def test_it_counts_photos_and_videos(self):
        create_test_photo(owner=self.user, video=True)
        create_test_photo(owner=self.user)

        body = self.health()

        self.assertEqual(2, body["photos"])
        self.assertEqual(1, body["videos"])

    def test_a_trashed_item_is_not_counted_as_live(self):
        trashed = create_test_photo(owner=self.user)
        Photo.objects.filter(pk=trashed.pk).update(in_trashcan=True)

        body = self.health()

        self.assertEqual(0, body["photos"])
        self.assertEqual(1, body["trash"])

    def test_it_counts_the_duplicate_groups_awaiting_a_decision(self):
        # The factory makes the photos of the group as well.
        create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.VISUAL_DUPLICATE
        )

        self.assertEqual(1, self.health()["duplicates"])

    def test_another_users_library_is_not_counted(self):
        create_test_photo(owner=create_test_user())

        self.assertEqual(0, self.health()["photos"])

    def test_anonymous_is_refused(self):
        self.assertEqual(401, APIClient().get("/api/library-health/").status_code)

    def test_duplicate_bytes_and_constant_query_count(self):
        create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.VISUAL_DUPLICATE
        )
        with CaptureQueriesContext(connection) as one_group_queries:
            one_group = self.health()

        for _ in range(3):
            create_test_duplicate(
                owner=self.user, duplicate_type=Duplicate.DuplicateType.VISUAL_DUPLICATE
            )
        with CaptureQueriesContext(connection) as four_groups_queries:
            four_groups = self.health()

        self.assertEqual(1, one_group["duplicates"])
        self.assertEqual(4, four_groups["duplicates"])
        self.assertEqual(one_group["duplicate_bytes"] * 4, four_groups["duplicate_bytes"])
        self.assertEqual(len(one_group_queries), len(four_groups_queries))
