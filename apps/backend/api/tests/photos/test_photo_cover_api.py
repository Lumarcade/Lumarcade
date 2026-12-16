from __future__ import annotations

from unittest import mock

from django.test import TestCase
from rest_framework.test import APIClient

from api.tests.utils import create_test_photo, create_test_user
from api.views import photo_cover


class PhotoCoverApiTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.photo = create_test_photo(owner=self.user, video=True, video_length="1200")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.url = f"/api/photos/{self.photo.pk}/cover/"
        self.rebuild = mock.patch.object(photo_cover.render, "regenerate_thumbnails")
        self.rebuild_mock = self.rebuild.start()
        self.addCleanup(self.rebuild.stop)

    def test_the_cover_is_stored_at_the_given_second(self) -> None:
        response = self.client.put(self.url, {"seconds": 42}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["cover_seconds"], 42)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.cover_seconds, 42)
        self.rebuild_mock.assert_called_once()

    def test_render_failure_preserves_previous_cover(self):
        self.rebuild_mock.side_effect = OSError("test render failed")
        with self.assertRaises(OSError):
            self.client.put(self.url, {"seconds": 42}, format="json")
        self.photo.refresh_from_db()
        self.assertIsNone(self.photo.cover_seconds)

    def test_a_second_past_the_end_is_refused(self) -> None:
        response = self.client.put(self.url, {"seconds": 2000}, format="json")
        self.assertEqual(response.status_code, 400)
        self.photo.refresh_from_db()
        self.assertIsNone(self.photo.cover_seconds)

    def test_another_users_video_is_not_found(self) -> None:
        self.client.force_authenticate(self.other)
        response = self.client.put(self.url, {"seconds": 42}, format="json")
        self.assertEqual(response.status_code, 404)
        self.photo.refresh_from_db()
        self.assertIsNone(self.photo.cover_seconds)
