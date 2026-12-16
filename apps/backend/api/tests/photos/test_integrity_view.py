"""``GET /api/integrity/`` (1.6.0.41): what is missing from a library."""

from django.test import TestCase
from rest_framework.test import APIClient

from api.models import Photo
from api.tests.utils import create_test_photo, create_test_user


class IntegrityReportViewTestCase(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _report(self) -> dict:
        response = self.client.get("/api/integrity/")
        self.assertEqual(200, response.status_code)
        return response.json()

    def test_an_empty_library_reports_zeros(self):
        body = self._report()

        self.assertEqual(0, body["total"])
        self.assertEqual(0, body["broken"])
        self.assertEqual([], body["entries"])

    def test_healthy_photos_are_not_listed(self):
        create_test_photo(owner=self.user)
        create_test_photo(owner=self.user)

        body = self._report()

        self.assertEqual(2, body["total"])
        # No metadata row is counted, but it is not breakage: the photo still shows.
        self.assertEqual(2, body["no_metadata"])
        self.assertEqual(0, body["broken"])
        self.assertEqual([], body["entries"])

    def test_a_photo_without_a_file_is_named(self):
        photo = create_test_photo(owner=self.user)
        Photo.objects.filter(pk=photo.pk).update(main_file=None)

        body = self._report()

        self.assertEqual(1, body["no_file"])
        self.assertEqual(1, body["broken"])
        self.assertEqual(photo.image_hash, body["entries"][0]["image_hash"])
        self.assertIsNone(body["entries"][0]["path"])
        self.assertIn("missing_file", body["entries"][0]["reasons"])

    def test_a_photo_without_a_big_thumbnail_is_named(self):
        photo = create_test_photo(owner=self.user)
        # The factory writes a thumbnail with a name; clear that column.
        photo.thumbnail.thumbnail_big = ""
        photo.thumbnail.save(update_fields=["thumbnail_big"])

        body = self._report()

        self.assertEqual(1, body["no_thumbnail"])
        self.assertIn("missing_thumbnail", body["entries"][0]["reasons"])

    def test_another_users_photos_are_not_counted(self):
        other = create_test_user()
        broken = create_test_photo(owner=other)
        Photo.objects.filter(pk=broken.pk).update(main_file=None)
        create_test_photo(owner=self.user)

        body = self._report()

        self.assertEqual(1, body["total"])
        self.assertEqual(0, body["broken"])

    def test_anonymous_is_refused(self):
        self.assertEqual(401, APIClient().get("/api/integrity/").status_code)

    def test_out_of_library_and_trashed_photos_are_excluded_from_broken(self):
        vault_photo = create_test_photo(owner=self.user)
        Photo.objects.filter(pk=vault_photo.pk).update(
            out_of_library=True, hidden=True, main_file=None
        )
        trashed_photo = create_test_photo(owner=self.user)
        Photo.objects.filter(pk=trashed_photo.pk).update(
            in_trashcan=True, main_file=None
        )

        body = self._report()

        self.assertEqual(1, body["total"])
        self.assertEqual(0, body["broken"])
        self.assertEqual([], body["entries"])
