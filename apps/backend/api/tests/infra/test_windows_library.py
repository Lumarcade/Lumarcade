import os
from datetime import UTC, datetime
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from api.metadata.datetime_rules import CaptureTime
from api.metadata.photo_datetime import extract_date_time, video_file_modified_time
from api.models import PhotoOcr
from api.tests.utils import create_test_photo, create_test_user


class WindowsLibraryTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_video_fallback_and_metadata_priority(self):
        photo = create_test_photo(owner=self.user, video=True, exif_timestamp=None)
        stamp = datetime(2020, 4, 1, tzinfo=UTC)
        os.utime(photo.main_file.path, (stamp.timestamp(), stamp.timestamp()))
        with patch("api.metadata.photo_datetime.datetime_rules.extract_local_date_time", return_value=None):
            extract_date_time(photo)
        self.assertEqual(video_file_modified_time(photo).instant(), stamp)
        self.assertEqual(photo.exif_timestamp, video_file_modified_time(photo).local_time)
        known = CaptureTime(datetime(2021, 3, 2, tzinfo=UTC))
        with patch("api.metadata.photo_datetime.datetime_rules.extract_local_date_time", return_value=known):
            extract_date_time(photo)
        self.assertEqual(photo.exif_timestamp, known.local_time)
        with patch("api.metadata.photo_datetime.datetime_rules.extract_local_date_time", return_value=None):
            extract_date_time(photo)
        self.assertEqual(photo.exif_timestamp, known.local_time)

    def test_repair_only_undated_existing_public_videos(self):
        def make(**kwargs):
            return create_test_photo(owner=self.user, video=True, **kwargs)
        target = make(exif_timestamp=None)
        missing = make(exif_timestamp=None)
        os.unlink(missing.main_file.path)
        private = make(exif_timestamp=None, out_of_library=True)
        known = make(exif_timestamp=datetime(2022, 1, 1, tzinfo=UTC))
        url = "/api/photos/video-date-repair/"
        self.assertEqual(self.client.get(url).json(), {"available": 1, "updated": 0, "skipped": 1})
        self.assertEqual(self.client.post(url).json(), {"available": 1, "updated": 1, "skipped": 1})
        for photo in (target, private, missing, known):
            photo.refresh_from_db()
        self.assertEqual(target.exif_timestamp, video_file_modified_time(target).local_time)
        self.assertIsNone(private.exif_timestamp)
        self.assertIsNone(missing.exif_timestamp)
        self.assertEqual(known.exif_timestamp, datetime(2022, 1, 1, tzinfo=UTC))

    def test_ocr_search_and_isolation(self):
        def make(text, **kwargs):
            photo = create_test_photo(owner=self.user, **kwargs)
            PhotoOcr.objects.create(photo=photo, text=text)
            return photo
        invoice = make("invoice 123", is_document=True)
        make("invoice", out_of_library=True)
        make("")
        make(" \n\t")
        other = create_test_photo(owner=create_test_user())
        PhotoOcr.objects.create(photo=other, text="invoice 123")
        make("chat text", is_screenshot=True)
        url = "/api/photos/ocr-drawer/"
        self.assertEqual(len(self.client.get(url).json()["items"]), 2)
        self.assertEqual(self.client.get(url, {"q": "123", "kind": "documents"}).json()["items"],
                         [{"image_hash": invoice.image_hash, "snippet": "invoice 123"}])
