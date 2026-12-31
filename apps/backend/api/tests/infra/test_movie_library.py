"""Targeted tests for 1.9.0.23 standalone movie library."""

from __future__ import annotations

import tempfile
from pathlib import Path
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.models import MovieItem, MovieLibraryConfig, Photo, User
from api.movies import scanner, subtitles, tmdb


class MovieLibraryTests(TestCase):
    def setUp(self) -> None:
        self.data_tmp = tempfile.TemporaryDirectory()
        self.movie_tmp = tempfile.TemporaryDirectory()
        self.outside_tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.data_tmp.cleanup)
        self.addCleanup(self.movie_tmp.cleanup)
        self.addCleanup(self.outside_tmp.cleanup)

        override = override_settings(BASE_DATA=self.data_tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        self.user = User.objects.create_user(username="movie-user", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

        self.root = Path(self.movie_tmp.name)
        sub = self.root / "SciFi"
        sub.mkdir()
        self.video = sub / "Interstellar.2014.1080p.mp4"
        self.video.write_bytes(b"0123456789ABCDEF" * 100)
        self.poster = sub / "poster.jpg"
        self.poster.write_bytes(b"\xff\xd8\xff\xe0FAKEJPG")
        self.srt = sub / "Interstellar.2014.1080p.zh.srt"
        self.srt.write_text(
            "1\n00:00:01,250 --> 00:00:03,500\n你好，星际穿越\n",
            encoding="utf-8",
        )
        self.outside_sub = Path(self.outside_tmp.name) / "secret.srt"
        self.outside_sub.write_text("1\n00:00:00,000 --> 00:00:01,000\nsecret\n", encoding="utf-8")

        self.config = MovieLibraryConfig.objects.create(
            owner=self.user,
            root_path=str(self.root),
        )

    def test_scan_recursive_isolated_from_photo_table(self) -> None:
        res = scanner.scan_movie_library(self.user)
        self.assertEqual(res["scanned"], 1)
        self.assertEqual(res["added"], 1)
        self.assertEqual(Photo.objects.count(), 0)

        movie = MovieItem.objects.get(owner=self.user)
        self.assertEqual(movie.title, "Interstellar")
        self.assertEqual(movie.release_year, 2014)
        self.assertEqual(movie.rel_dir, "SciFi")
        self.assertEqual(movie.poster_path, str(self.poster.resolve()))
        self.assertEqual(len(movie.subtitles_json), 1)
        self.assertEqual(movie.subtitles_json[0]["label"], "zh")

    def test_srt_to_vtt_and_traversal_guard(self) -> None:
        vtt = subtitles.load_subtitle_as_vtt(str(self.srt), str(self.root.resolve()))
        assert vtt is not None
        self.assertTrue(vtt.startswith("WEBVTT"))
        self.assertIn("00:00:01.250 --> 00:00:03.500", vtt)
        self.assertIn("你好，星际穿越", vtt)

        # Outside root must be blocked.
        self.assertIsNone(
            subtitles.load_subtitle_as_vtt(str(self.outside_sub), str(self.root.resolve()))
        )

    def test_range_stream_subtitle_and_resume_endpoints(self) -> None:
        scanner.scan_movie_library(self.user)
        movie = MovieItem.objects.get(owner=self.user)

        stream_res = self.client.get(
            f"/api/windows/movies/{movie.pk}/stream/",
            HTTP_RANGE="bytes=0-15",
        )
        self.assertEqual(stream_res.status_code, 206)
        self.assertEqual(b"".join(stream_res.streaming_content), b"0123456789ABCDEF")

        sub_res = self.client.get(f"/api/windows/movies/{movie.pk}/subtitles/0/")
        self.assertEqual(sub_res.status_code, 200)
        self.assertIn("text/vtt", sub_res["Content-Type"])
        self.assertIn("00:00:01.250", sub_res.content.decode("utf-8"))

        prog = self.client.post(
            f"/api/windows/movies/{movie.pk}/progress/",
            {"position_sec": 125.5, "duration_sec": 1000.0},
            format="json",
        )
        self.assertEqual(prog.status_code, 200)

        listing = self.client.get("/api/windows/movies/")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(len(listing.json()["continue_watching"]), 1)
        self.assertEqual(listing.json()["continue_watching"][0]["position_sec"], 125.5)

    def test_tmdb_scrape_and_offline_degradation(self) -> None:
        scanner.scan_movie_library(self.user)
        movie = MovieItem.objects.get(owner=self.user)

        # Without key -> degrades silently.
        no_key = tmdb.scrape_movie_library(self.user)
        self.assertFalse(no_key["configured"])
        self.assertEqual(no_key["scraped"], 0)

        self.config.tmdb_api_key = "fake-key"
        self.config.save(update_fields=["tmdb_api_key"])

        search_resp = mock.Mock()
        search_resp.raise_for_status.return_value = None
        search_resp.json.return_value = {
            "results": [
                {
                    "id": 157336,
                    "title": "星际穿越",
                    "overview": "穿越虫洞寻找人类新家园。",
                    "vote_average": 8.4,
                    "release_date": "2014-11-07",
                    "poster_path": "/poster.jpg",
                }
            ]
        }
        detail_resp = mock.Mock()
        detail_resp.raise_for_status.return_value = None
        detail_resp.json.return_value = {"genres": [{"name": "科幻"}]}
        img_resp = mock.Mock()
        img_resp.raise_for_status.return_value = None
        img_resp.content = b"\xff\xd8\xff\xe0TMDB"

        with mock.patch("api.movies.tmdb.requests.get", side_effect=[search_resp, detail_resp, img_resp]):
            res = tmdb.scrape_movie_library(self.user, movie_id=movie.pk)
        self.assertEqual(res["scraped"], 1)
        movie.refresh_from_db()
        self.assertEqual(movie.title, "星际穿越")
        self.assertEqual(movie.rating, 8.4)
        self.assertEqual(movie.genres_json, ["科幻"])

        # Network error degrades silently without raising.
        with mock.patch("api.movies.tmdb.requests.get", side_effect=OSError("offline")):
            res_err = tmdb.scrape_movie_library(self.user, movie_id=movie.pk)
        self.assertEqual(res_err["scraped"], 0)
        self.assertEqual(res_err["skipped"], 1)

    def test_private_door_blocks_movie_endpoints(self) -> None:
        with mock.patch("api.views.windows_movies.private_door_open", return_value=True):
            self.assertEqual(self.client.get("/api/windows/movies/").status_code, 403)
            self.assertEqual(self.client.get("/api/windows/movies/config/").status_code, 403)
