"""GET /api/library/ordered/: the timeline's photos in one flat order.

The view exists because the photo lists group by day: there is no ordering by
file size anywhere else in the API, and a client that sorts one page of them
sorts nothing. It reads the photo set through ``own_view``, like ``/api/days/``,
so the sorted view holds exactly what the timeline holds.
"""

from __future__ import annotations

from datetime import UTC, datetime

from django.test import TestCase
from rest_framework.test import APIClient

from api.models.photo import Photo
from api.tests.utils import create_test_photo, create_test_user

URL = "/api/library/ordered/"


class LibraryOrderViewTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def photo_with_size(self, size: int, **kwargs: object) -> Photo:
        photo = create_test_photo(owner=self.user, **kwargs)
        file = photo.main_file
        assert file is not None
        file.size = size
        file.save(update_fields=["size"])
        return photo

    def test_it_lists_the_largest_first_by_default(self) -> None:
        small = self.photo_with_size(100)
        large = self.photo_with_size(9000)
        middle = self.photo_with_size(500)

        body = self.client.get(URL).json()

        self.assertEqual(body["count"], 3)
        self.assertEqual(
            [row["id"] for row in body["results"]],
            [str(large.pk), str(middle.pk), str(small.pk)],
        )
        self.assertEqual(body["results"][0]["size"], 9000)

    def test_smallest_first_when_asked(self) -> None:
        self.photo_with_size(100)
        self.photo_with_size(9000)

        body = self.client.get(URL, {"desc": "false"}).json()

        self.assertEqual([row["size"] for row in body["results"]], [100, 9000])

    def test_a_row_carries_what_a_grid_tile_draws(self) -> None:
        """The row is a tile: its shape, its media kind, and the flags the grid
        badge and the clip/poster decision read (1.6.0.25)."""
        self.photo_with_size(200, video=True)

        row = self.client.get(URL).json()["results"][0]

        self.assertEqual(row["type"], "video")
        self.assertTrue(row["video"])
        # The test factory's thumbnail gives every tile a shape.
        self.assertGreater(row["aspect_ratio"], 0)
        self.assertIn("animated_preview", row)
        self.assertIn("video_poster", row)
        self.assertIn("is_hdr", row)

    def test_a_photo_without_a_thumbnail_is_not_listed(self) -> None:
        """The timeline only shows photos whose tile can be laid out; the sorted
        view is the same set, so its count matches the day list's."""
        photo = self.photo_with_size(10)
        photo.thumbnail.delete()

        body = self.client.get(URL).json()

        self.assertEqual(body["count"], 0)

    def test_the_media_filter_narrows_like_the_timeline(self) -> None:
        self.photo_with_size(100)
        video = self.photo_with_size(200, video=True)

        videos = self.client.get(URL, {"media": "videos"}).json()
        photos = self.client.get(URL, {"media": "photos"}).json()

        self.assertEqual([row["id"] for row in videos["results"]], [str(video.pk)])
        self.assertEqual(photos["count"], 1)
        self.assertEqual(photos["results"][0]["video"], False)

    def test_duration_order_is_numeric_and_keeps_the_filter(self) -> None:
        short = self.photo_with_size(10, video=True, video_length="9")
        long = self.photo_with_size(20, video=True, video_length="100")
        self.photo_with_size(30)

        ordered = self.client.get(URL, {"order_by": "video_length", "media": "videos"}).json()
        self.assertEqual([row["id"] for row in ordered["results"]], [str(long.pk), str(short.pk)])
        filtered = self.client.get(URL, {"order_by": "video_length", "min_video_seconds": 10}).json()
        self.assertEqual([row["id"] for row in filtered["results"]], [str(long.pk)])

    def test_hidden_screenshots_and_documents_are_filtered(self) -> None:
        screenshot = self.photo_with_size(10, is_screenshot=True)
        document = self.photo_with_size(20, is_document=True)
        kept = self.photo_with_size(30)

        body = self.client.get(
            URL, {"hide_screenshots": "true", "hide_documents": "true"}
        ).json()

        self.assertEqual([row["id"] for row in body["results"]], [str(kept.pk)])
        self.assertNotIn(str(screenshot.pk), [row["id"] for row in body["results"]])
        self.assertNotIn(str(document.pk), [row["id"] for row in body["results"]])

    def test_favorites_only_lists_the_rated_photos(self) -> None:
        favorite = self.photo_with_size(10, rating=5)
        self.photo_with_size(20)

        body = self.client.get(URL, {"favorite": "true"}).json()

        self.assertEqual([row["id"] for row in body["results"]], [str(favorite.pk)])

    def test_archived_photos_are_left_out(self) -> None:
        """The timeline hides archived photos (#545), and its sort is the same
        view (1.6.0.25)."""
        self.photo_with_size(10, archived=True)
        kept = self.photo_with_size(20)

        body = self.client.get(URL).json()

        self.assertEqual([row["id"] for row in body["results"]], [str(kept.pk)])

    def test_ordering_by_date_taken(self) -> None:
        older = self.photo_with_size(
            10, exif_timestamp=datetime(2020, 1, 1, tzinfo=UTC)
        )
        newer = self.photo_with_size(
            20, exif_timestamp=datetime(2024, 1, 1, tzinfo=UTC)
        )

        body = self.client.get(URL, {"order_by": "exif_timestamp"}).json()

        self.assertEqual(
            [row["id"] for row in body["results"]], [str(newer.pk), str(older.pk)]
        )

    def test_a_video_without_exif_time_uses_its_file_time(self) -> None:
        """A video with no EXIF date shows the file's own modification time,
        and the row says that is what it is (1.6.0.24)."""
        video = self.photo_with_size(500, video=True)
        video.file_modified = datetime(2023, 5, 6, 7, 8, tzinfo=UTC)
        video.save(update_fields=["file_modified"])

        body = self.client.get(URL).json()

        row = body["results"][0]
        self.assertEqual(row["time_source"], "modified")
        self.assertTrue(row["time"].startswith("2023-05-06"))

    def test_ordering_by_time_mixes_exif_and_file_times(self) -> None:
        """Ordering by time puts a video with only a file time where that time
        belongs, not at the end (1.6.0.24)."""
        older = self.photo_with_size(
            10, exif_timestamp=datetime(2020, 1, 1, tzinfo=UTC)
        )
        video = self.photo_with_size(20, video=True)
        video.file_modified = datetime(2022, 1, 1, tzinfo=UTC)
        video.save(update_fields=["file_modified"])

        body = self.client.get(URL, {"order_by": "exif_timestamp"}).json()

        self.assertEqual(
            [row["id"] for row in body["results"]], [str(video.pk), str(older.pk)]
        )

    def test_a_row_with_no_time_at_all_uses_when_it_was_imported(self) -> None:
        self.photo_with_size(10)

        body = self.client.get(URL).json()

        self.assertEqual(body["results"][0]["time_source"], "added")
        self.assertIsNotNone(body["results"][0]["time"])

    def test_it_never_lists_another_users_photos(self) -> None:
        create_test_photo(owner=self.other)

        body = self.client.get(URL).json()

        self.assertEqual(body["count"], 0)

    def test_trashed_and_removed_photos_are_left_out(self) -> None:
        self.photo_with_size(10, in_trashcan=True)
        self.photo_with_size(20, removed=True)
        kept = self.photo_with_size(30)

        body = self.client.get(URL).json()

        self.assertEqual([row["id"] for row in body["results"]], [str(kept.pk)])

    def test_it_pages(self) -> None:
        for index in range(3):
            self.photo_with_size(index + 1)

        body = self.client.get(URL, {"page_size": 2}).json()

        self.assertEqual(body["count"], 3)
        self.assertEqual(len(body["results"]), 2)
        self.assertIsNotNone(body["next"])

    def test_the_order_spans_pages(self) -> None:
        """The ordering is the whole library's, not one page's: pages walked by
        their next link read one global order (the roadmap's acceptance check
        for the Largest files view, across pages, not just within one)."""
        for size in (10, 30, 50, 20, 40):
            self.photo_with_size(size)

        sizes: list[int] = []
        url: str | None = f"{URL}?page_size=2"
        while url:
            body = self.client.get(url).json()
            sizes.extend(row["size"] for row in body["results"])
            url = body["next"]

        self.assertEqual(sizes, [50, 40, 30, 20, 10])

    def test_a_page_reads_the_same_again(self) -> None:
        """Paging on does not reshuffle an earlier page: the order is
        deterministic (the tie-breakers added_on and pk make it total)."""
        for size in (10, 30, 50, 20, 40):
            self.photo_with_size(size)

        first = self.client.get(URL, {"page_size": 3}).json()
        self.client.get(URL, {"page_size": 3, "page": 2})
        again = self.client.get(URL, {"page_size": 3}).json()

        self.assertEqual(
            [row["size"] for row in again["results"]],
            [row["size"] for row in first["results"]],
        )

    def test_an_unknown_order_is_refused(self) -> None:
        """A sort the view cannot do is a 400 naming it, not a silent default."""
        response = self.client.get(URL, {"order_by": "colour"})

        self.assertEqual(response.status_code, 400)
        self.assertIn("order_by", response.json()["errors"][0]["field"])

    def test_anonymous_is_refused(self) -> None:
        self.client.force_authenticate(user=None)

        self.assertEqual(self.client.get(URL).status_code, 401)
