"""Regression tests for 1.9.0.28 Batch 1 (pure backend performance foundation).

Covers:
- #25 Rate-limited VaultSpace grant renewal (avoids SQLite write locks on reads)
- #26 Unified idle unload for in-process ONNX models (watermark + visual detectors)
- #19 Safe movie library scan (never prunes on unreadable root or partial walk error)
- #20 Movie library backend pagination (backward compatible without page/page_size)
- #24 Pending folder bounded min-heap (avoids full sort & only checks winners)
"""

from __future__ import annotations

import datetime
import os
import sys
import tempfile
import types
from pathlib import Path
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from api.jobs.pool import Pool, PoolSettings
from api.models import MovieItem, MovieLibraryConfig, Photo
from api.movies import scanner as movie_scanner
from api.photos import watermark
from api.review import visual_detectors
from api.runtime import supervisor
from api.tests.utils import create_test_file, create_test_photo, create_test_user
from api.vault import unlock
from api.vault.models import VaultSpace
from api.views import windows_folders

PRIVATE_PORT = 8001


class VaultGrantRenewalThrottleTests(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.space = VaultSpace.objects.create(user=self.user)
        self.space.set_passphrase("correct horse battery")
        self.token = unlock.issue_grant(self.space)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_rapid_reads_throttle_writes_and_force_touch_overrides(self) -> None:
        t0 = datetime.datetime(2027, 1, 2, 12, 0, 0, tzinfo=datetime.UTC)
        self.space.grant_expires_at = t0 + unlock.GRANT_TTL
        self.space.save(update_fields=["grant_expires_at"])

        with (
            mock.patch.object(unlock.timezone, "now", return_value=t0 + datetime.timedelta(seconds=5)),
            mock.patch.object(self.space, "save", wraps=self.space.save) as save_mock,
        ):
            for _ in range(10):
                self.assertTrue(unlock.grant_valid(self.space, self.token, user=self.user))
            self.assertEqual(save_mock.call_count, 0)

        # force_touch=True always renews immediately.
        t_force = t0 + datetime.timedelta(seconds=10)
        with (
            mock.patch.object(unlock.timezone, "now", return_value=t_force),
            mock.patch.object(self.space, "save", wraps=self.space.save) as save_mock,
        ):
            self.assertTrue(
                unlock.grant_valid(self.space, self.token, force_touch=True, user=self.user)
            )
            save_mock.assert_called_once_with(update_fields=["grant_expires_at"])
            self.assertEqual(self.space.grant_expires_at, t_force + unlock.GRANT_TTL)

        # touch=False never writes even past the renewal threshold.
        t_past = t_force + datetime.timedelta(seconds=90)
        with (
            mock.patch.object(unlock.timezone, "now", return_value=t_past),
            mock.patch.object(self.space, "save", wraps=self.space.save) as save_mock,
        ):
            self.assertTrue(
                unlock.grant_valid(self.space, self.token, touch=False, user=self.user)
            )
            self.assertEqual(save_mock.call_count, 0)

        # After >= 60s elapsed (remaining <= 120s), exactly one renewal write occurs,
        # then subsequent calls in the new window do not write again.
        with (
            mock.patch.object(unlock.timezone, "now", return_value=t_past),
            mock.patch.object(self.space, "save", wraps=self.space.save) as save_mock,
        ):
            self.assertTrue(unlock.grant_valid(self.space, self.token, user=self.user))
            self.assertTrue(unlock.grant_valid(self.space, self.token, user=self.user))
            self.assertTrue(unlock.grant_valid(self.space, self.token, user=self.user))
            save_mock.assert_called_once_with(update_fields=["grant_expires_at"])
            self.assertEqual(self.space.grant_expires_at, t_past + unlock.GRANT_TTL)

    def test_lock_and_expiry_revoke_access_immediately(self) -> None:
        resp = self.client.post("/api/vault/lock/", HTTP_X_VAULT_TOKEN=self.token)
        self.assertEqual(resp.status_code, 204)
        self.space.refresh_from_db()
        self.assertFalse(unlock.grant_valid(self.space, self.token, user=self.user))

        token2 = unlock.issue_grant(self.space)
        self.space.grant_expires_at = timezone.now() - datetime.timedelta(seconds=1)
        self.space.save(update_fields=["grant_expires_at"])
        self.assertFalse(unlock.grant_valid(self.space, token2, user=self.user))


class UnifiedOnnxIdleUnloadTests(TestCase):
    def setUp(self) -> None:
        watermark.unload_all_sessions()
        visual_detectors.unload_all_sessions()
        self.addCleanup(watermark.unload_all_sessions)
        self.addCleanup(visual_detectors.unload_all_sessions)

    def test_idle_unload_skips_before_timeout_and_while_busy_then_lazy_reloads(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        wm_model = Path(tmp.name) / "lama.onnx"
        vd_model = Path(tmp.name) / "aigc.onnx"
        wm_model.write_bytes(b"fake-onnx")
        vd_model.write_bytes(b"fake-onnx")

        created: list[object] = []

        class FakeSession:
            def __init__(self, path: str, providers: list[str] | None = None) -> None:
                self.path = path
                self.providers = providers
                created.append(self)

        fake_ort = types.SimpleNamespace(InferenceSession=FakeSession)

        with (
            mock.patch.dict(sys.modules, {"onnxruntime": fake_ort}),
            mock.patch.object(watermark, "model_path", return_value=wm_model),
            mock.patch.object(visual_detectors, "model_path", return_value=vd_model),
        ):
            wm_s1 = watermark._get_session()
            vd_s1 = visual_detectors._get_session(visual_detectors.AIGC_COMPONENT_ID)
            self.assertIsNotNone(wm_s1)
            self.assertIsNotNone(vd_s1)
            self.assertGreater(watermark.last_used_at(), 0.0)
            self.assertGreater(visual_detectors.last_used_at(visual_detectors.AIGC_COMPONENT_ID), 0.0)

            base_mono = max(
                watermark.last_used_at(),
                visual_detectors.last_used_at(visual_detectors.AIGC_COMPONENT_ID),
            )

            # Not yet idle for 120s -> nothing unloaded.
            early = supervisor.unload_all_idle_inprocess_models(
                idle_seconds=120, now_mono=base_mono + 60.0
            )
            self.assertEqual(early, {"visual_detectors": 0, "watermark": 0, "total": 0})
            self.assertIs(watermark._session, wm_s1)
            self.assertIn(visual_detectors.AIGC_COMPONENT_ID, visual_detectors._sessions)

            # Actively running inference -> must NOT unload even past idle threshold.
            with watermark._use_session(), visual_detectors._use_session(visual_detectors.AIGC_COMPONENT_ID):
                busy = supervisor.unload_all_idle_inprocess_models(
                    idle_seconds=120, now_mono=base_mono + 500.0
                )
                self.assertEqual(busy, {"visual_detectors": 0, "watermark": 0, "total": 0})
                self.assertIs(watermark._session, wm_s1)
                self.assertIn(visual_detectors.AIGC_COMPONENT_ID, visual_detectors._sessions)

            # Idle >= 120s after inference finishes -> both unloaded and references cleared.
            after_mono = (
                max(
                    watermark.last_used_at(),
                    visual_detectors.last_used_at(visual_detectors.AIGC_COMPONENT_ID),
                )
                + 121.0
            )
            unloaded = supervisor.unload_all_idle_inprocess_models(
                idle_seconds=120, now_mono=after_mono
            )
            self.assertEqual(unloaded, {"visual_detectors": 1, "watermark": 1, "total": 2})
            self.assertIsNone(watermark._session)
            self.assertEqual(visual_detectors._sessions, {})

            # Next access cleanly lazy-loads fresh sessions.
            wm_s2 = watermark._get_session()
            vd_s2 = visual_detectors._get_session(visual_detectors.AIGC_COMPONENT_ID)
            self.assertIsNot(wm_s2, wm_s1)
            self.assertIsNot(vd_s2, vd_s1)
            self.assertEqual(len(created), 4)

    def test_pool_and_watchdog_hook_unified_idle_unload(self) -> None:
        pool = Pool(PoolSettings(workers=1))
        self.addCleanup(pool.request_stop)
        actions = [entry.action for entry in pool.periodic]
        self.assertIn(pool._unload_idle_inprocess_models, actions)

        with mock.patch.object(supervisor, "unload_all_idle_inprocess_models") as unload_mock:
            pool._unload_idle_inprocess_models()
            unload_mock.assert_called_once_with()

        with (
            mock.patch.object(supervisor, "unload_all_idle_inprocess_models") as unload_mock,
            mock.patch.object(supervisor, "_reap_exited"),
            mock.patch.object(supervisor, "SERVICES", {}),
        ):
            supervisor.check_services()
            unload_mock.assert_called_once_with(supervisor.IDLE_UNLOAD_SECONDS)


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class MovieSafeScanAndPaginationTests(TestCase):
    def setUp(self) -> None:
        self.data_tmp = tempfile.TemporaryDirectory()
        self.movie_tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.data_tmp.cleanup)
        self.addCleanup(self.movie_tmp.cleanup)
        override = override_settings(BASE_DATA=self.data_tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        self.user = create_test_user(is_staff=True, is_superuser=True)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.root = Path(self.movie_tmp.name).resolve()
        self.config = MovieLibraryConfig.objects.create(
            owner=self.user, root_path=str(self.root)
        )

    def test_partial_walk_error_and_unreadable_root_never_prune(self) -> None:
        keep_file = self.root / "Visible.2024.mp4"
        missing_dir = self.root / "OfflineMount"
        missing_dir.mkdir()
        hidden_file = missing_dir / "Mounted.2025.mp4"
        keep_file.write_bytes(b"0123456789")
        hidden_file.write_bytes(b"0123456789")

        first = movie_scanner.scan_movie_library(self.user)
        self.assertEqual(first["scanned"], 2)
        self.assertFalse(first["incomplete"])
        self.assertFalse(first["skipped_prune"])
        self.assertEqual(first["walk_error_count"], 0)

        mounted = MovieItem.objects.get(owner=self.user, file_path=str(hidden_file))
        watched_at = timezone.now()
        mounted.tmdb_id = 4242
        mounted.overview = "Saved metadata"
        mounted.rating = 8.8
        mounted.position_sec = 321.5
        mounted.last_watched_at = watched_at
        mounted.save()

        # Simulate partial PermissionError during os.walk on OfflineMount.
        def partial_walk(top, onerror=None, **kwargs):
            yield str(self.root), ["OfflineMount"], [keep_file.name]
            if onerror is not None:
                onerror(PermissionError(13, "Permission denied", str(missing_dir)))

        with mock.patch.object(movie_scanner.os, "walk", side_effect=partial_walk):
            res = movie_scanner.scan_movie_library(self.user)

        self.assertTrue(res["incomplete"])
        self.assertTrue(res["skipped_prune"])
        self.assertEqual(res["removed"], 0)
        self.assertEqual(res["walk_error_count"], 1)
        self.assertEqual(res["walk_errors"][0]["path"], "OfflineMount")
        mounted.refresh_from_db()
        self.assertEqual(mounted.tmdb_id, 4242)
        self.assertEqual(mounted.overview, "Saved metadata")
        self.assertEqual(mounted.rating, 8.8)
        self.assertEqual(mounted.position_sec, 321.5)
        self.assertEqual(mounted.last_watched_at, watched_at)

        # Simulate unreadable root directory.
        with mock.patch.object(
            movie_scanner.os,
            "scandir",
            side_effect=PermissionError(13, "Access denied", str(self.root)),
        ):
            root_res = movie_scanner.scan_movie_library(self.user)
        self.assertEqual(root_res["error"], "root_unreadable")
        self.assertTrue(root_res["incomplete"])
        self.assertTrue(root_res["skipped_prune"])
        self.assertEqual(root_res["removed"], 0)
        self.assertEqual(MovieItem.objects.filter(owner=self.user).count(), 2)

        # Genuine deletion with clean complete walk still prunes properly.
        hidden_file.unlink()
        clean = movie_scanner.scan_movie_library(self.user)
        self.assertFalse(clean["incomplete"])
        self.assertFalse(clean["skipped_prune"])
        self.assertEqual(clean["walk_error_count"], 0)
        self.assertEqual(clean["removed"], 1)
        self.assertEqual(MovieItem.objects.filter(owner=self.user).count(), 1)

    def test_movie_list_pagination_and_legacy_compat(self) -> None:
        for idx in range(7):
            MovieItem.objects.create(
                owner=self.user,
                file_path=str(self.root / f"Movie_{idx:02d}.mp4"),
                title=f"Movie {idx:02d}",
                rel_dir="Drama" if idx % 2 == 0 else "SciFi",
                release_year=2020 + (idx % 3),
                genres_json=["科幻"] if idx % 2 else ["剧情"],
                position_sec=10.0 if idx == 0 else 0.0,
                last_watched_at=timezone.now() if idx == 0 else None,
            )

        # Private movie must stay excluded from items, total, facets, and continue_watching.
        priv_path = self.root / "Private.mp4"
        priv_path.write_bytes(b"secret")
        priv_file = create_test_file(path=str(priv_path), user=self.user)
        create_test_photo(
            owner=self.user, main_file=priv_file, video=True, out_of_library=True, hidden=True
        )
        MovieItem.objects.create(
            owner=self.user,
            file_path=str(priv_path),
            title="Private Movie",
            rel_dir="SecretFolder",
            release_year=1999,
            genres_json=["私密"],
            position_sec=99.0,
            last_watched_at=timezone.now(),
        )

        # Legacy request without page/page_size returns all public items.
        legacy = self.client.get("/api/windows/movies/")
        self.assertEqual(legacy.status_code, 200)
        legacy_body = legacy.json()
        self.assertEqual(legacy_body["total"], 7)
        self.assertEqual(len(legacy_body["items"]), 7)
        self.assertEqual(legacy_body["page"], 1)
        self.assertEqual(legacy_body["page_size"], 7)
        self.assertFalse(legacy_body["has_more"])
        self.assertNotIn("SecretFolder", legacy_body["folders"])
        self.assertNotIn(1999, legacy_body["years"])
        self.assertNotIn("私密", legacy_body["genres"])

        # Paginated requests return exact slices and has_more flags.
        p1 = self.client.get("/api/windows/movies/", {"page": "1", "page_size": "3"})
        self.assertEqual(p1.status_code, 200)
        b1 = p1.json()
        self.assertEqual([i["title"] for i in b1["items"]], ["Movie 00", "Movie 01", "Movie 02"])
        self.assertEqual(b1["total"], 7)
        self.assertEqual(b1["page"], 1)
        self.assertEqual(b1["page_size"], 3)
        self.assertTrue(b1["has_more"])

        p3 = self.client.get("/api/windows/movies/", {"page": "3", "page_size": "3"})
        self.assertEqual(p3.status_code, 200)
        b3 = p3.json()
        self.assertEqual([i["title"] for i in b3["items"]], ["Movie 06"])
        self.assertEqual(b3["total"], 7)
        self.assertFalse(b3["has_more"])

        # Genre filter + pagination.
        gf = self.client.get(
            "/api/windows/movies/", {"genre": "剧情", "page": "1", "page_size": "2"}
        )
        self.assertEqual(gf.status_code, 200)
        gb = gf.json()
        self.assertEqual(gb["total"], 4)
        self.assertEqual([i["title"] for i in gb["items"]], ["Movie 00", "Movie 02"])
        self.assertTrue(gb["has_more"])

        # Oversized page_size is capped at 200.
        capped = self.client.get("/api/windows/movies/", {"page_size": "9999"})
        self.assertEqual(capped.status_code, 200)
        self.assertEqual(capped.json()["page_size"], 200)

        # Port 8001 remains blocked.
        with mock.patch("api.views.windows_movies.private_door_open", return_value=True):
            self.assertEqual(self.client.get("/api/windows/movies/").status_code, 403)


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class PendingFolderBoundedHeapTests(TestCase):
    def setUp(self) -> None:
        windows_folders.clear_pending_folder_cache()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.scan_root = Path(self.tmp.name) / "scan"
        self.folder = self.scan_root / "burst"
        self.folder.mkdir(parents=True)

        self.admin = create_test_user(is_staff=True, is_superuser=True)
        self.admin.scan_directory = str(self.scan_root)
        self.admin.save(update_fields=["scan_directory"])
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_heap_returns_newest_limit_with_exact_total_and_winner_only_checks(self) -> None:
        base_ts = 1_700_000_000
        for idx in range(25):
            fp = self.folder / f"img_{idx:02d}.jpg"
            fp.write_bytes(b"img")
            os.utime(fp, (base_ts + idx * 10, base_ts + idx * 10))

        # Two files tied at the newest timestamp to verify ascending name tie-breaker.
        tie_b = self.folder / "tie_b.jpg"
        tie_a = self.folder / "tie_a.jpg"
        tie_b.write_bytes(b"b")
        tie_a.write_bytes(b"a")
        os.utime(tie_b, (base_ts + 999, base_ts + 999))
        os.utime(tie_a, (base_ts + 999, base_ts + 999))

        # Ingested file & private out_of_library file must be excluded.
        ingested = self.folder / "ingested.jpg"
        ingested.write_bytes(b"ing")
        os.utime(ingested, (base_ts + 5000, base_ts + 5000))
        create_test_photo(owner=self.admin, main_file=create_test_file(path=str(ingested)))

        priv = self.folder / "private.jpg"
        priv.write_bytes(b"priv")
        os.utime(priv, (base_ts + 6000, base_ts + 6000))
        create_test_photo(
            owner=self.admin,
            main_file=create_test_file(path=str(priv)),
            out_of_library=True,
            hidden=True,
        )

        checked_paths: list[str] = []

        def track_writing(path: str) -> bool:
            checked_paths.append(path)
            return False

        with mock.patch("api.views.windows_folders.being_written", side_effect=track_writing):
            res = self.client.get(
                "/api/windows/folders/pending/",
                {"path": str(self.folder), "limit": "5"},
            )

        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["total"], 27)
        self.assertTrue(body["truncated"])
        self.assertEqual(
            [item["name"] for item in body["items"]],
            ["tie_a.jpg", "tie_b.jpg", "img_24.jpg", "img_23.jpg", "img_22.jpg"],
        )
        # being_written is invoked only for the 5 retained heap winners.
        self.assertEqual(len(checked_paths), 5)

        # Port 8001 remains blocked.
        door_res = self.client.get(
            "/api/windows/folders/pending/",
            {"path": str(self.folder), "limit": "5"},
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(door_res.status_code, 403)
