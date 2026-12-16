from __future__ import annotations

import tempfile
from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings

from api.tests.utils import create_test_photo, create_test_user
from api.thumbnails import render
from api.thumbnails.covers import (
    MAX_SECONDS,
    alternate_cover_seconds,
    clamp_seconds,
    cover_seconds_for,
    default_cover_seconds,
)


class DefaultCoverSecondsTest(SimpleTestCase):
    def test_a_long_video_is_taken_a_quarter_in(self):
        self.assertEqual(default_cover_seconds(1200), 300)

    def test_the_cover_stops_at_ten_minutes(self):
        self.assertEqual(default_cover_seconds(7200), MAX_SECONDS)

    def test_a_short_video_is_taken_at_its_middle(self):
        self.assertEqual(default_cover_seconds(4), 2)

    def test_a_video_without_a_length_stays_at_the_start(self):
        self.assertEqual(default_cover_seconds(0), 0)

    def test_clamping_keeps_the_frame_inside_the_video(self):
        self.assertEqual(clamp_seconds(500, 100), 99.5)
        self.assertEqual(clamp_seconds(-5, 100), 0)

    def test_alternates_leave_out_the_current_frame(self):
        choices = alternate_cover_seconds(1200, 300)
        self.assertTrue(choices)
        self.assertTrue(all(abs(seconds - 300) >= 1 for seconds in choices))
        self.assertTrue(all(0 <= seconds <= 1200 for seconds in choices))


class VideoCoverSeekTest(SimpleTestCase):
    def setUp(self):
        media = tempfile.TemporaryDirectory()
        self.addCleanup(media.cleanup)
        settings = override_settings(MEDIA_ROOT=media.name)
        settings.enable()
        self.addCleanup(settings.disable)
        tonemap = mock.patch.object(render.color, "video_filter", return_value=None)
        tonemap.start()
        self.addCleanup(tonemap.stop)

    def test_the_seek_uses_the_cover_frame(self):
        with mock.patch.object(render.binaries, "run_tool") as run:
            render.create_thumbnail_for_video(
                "/v.mp4",
                "thumbnails_big",
                "h",
                seconds=123.456,
            )

        _, command = run.call_args.args
        self.assertEqual(command[command.index("-ss") + 1], "123.456")
        self.assertLess(command.index("-ss"), command.index("-i"))

    def test_the_first_frame_is_the_default(self):
        with mock.patch.object(render.binaries, "run_tool") as run:
            render.create_thumbnail_for_video("/v.mp4", "thumbnails_big", "h")

        _, command = run.call_args.args
        self.assertEqual(command[command.index("-ss") + 1], "0.000")


class VideoCoverGenerationTest(TestCase):
    def test_a_missing_video_thumbnail_uses_the_cover(self):
        photo = create_test_photo(
            owner=create_test_user(), video=True, video_length="1200"
        )

        with mock.patch.object(render, "create_thumbnail_for_video") as create:
            render._render_video(photo.thumbnail, {render.BIG: "poster.webp"}, False)

        self.assertEqual(create.call_args.kwargs["seconds"], 300)

    def test_a_stored_cover_wins(self):
        photo = create_test_photo(
            owner=create_test_user(),
            video=True,
            video_length="1200",
            cover_seconds=42,
        )

        self.assertEqual(cover_seconds_for(photo), 42)


class RebuildVideoCoversCommandTest(TestCase):
    def test_a_dry_run_renders_nothing(self):
        create_test_photo(owner=create_test_user(), video=True, video_length="1200")
        out = StringIO()

        with mock.patch.object(render, "regenerate_thumbnails") as regenerate:
            call_command("rebuild_video_covers", "--dry-run", stdout=out)

        regenerate.assert_not_called()
        self.assertIn("cover=300.0s", out.getvalue())

    def test_the_dedupe_pass_moves_the_second_video(self):
        user = create_test_user()
        first = create_test_photo(owner=user, video=True, video_length="1200")
        second = create_test_photo(owner=user, video=True, video_length="1200")
        for photo in (first, second):
            photo.perceptual_hash = "0123456789abcdef"
            photo.save(update_fields=["perceptual_hash"])

        with (
            mock.patch.object(render, "regenerate_thumbnails"),
            mock.patch.object(render, "refresh_perceptual_hash"),
        ):
            call_command(
                "rebuild_video_covers",
                "--dedupe-only",
                stdout=StringIO(),
                stderr=StringIO(),
            )

        first.refresh_from_db()
        second.refresh_from_db()
        self.assertNotEqual(first.cover_seconds, second.cover_seconds)
