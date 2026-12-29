from __future__ import annotations

import datetime
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from constance.test import override_config
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from api.directory_watcher import ingest_mode, scan_jobs
from api.models import LongRunningJob, TaskSchedule
from api.tests.utils import create_test_file, create_test_photo, create_test_user
from api.views.windows_folders import clear_pending_folder_cache

PRIVATE_PORT = 8001


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class PendingFolderAndIngestTests(APITestCase):
    def setUp(self) -> None:
        clear_pending_folder_cache()
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.scan_root = Path(self.temp_dir.name) / "scan"
        self.outside_root = Path(self.temp_dir.name) / "outside"
        self.folder = self.scan_root / "trip"
        self.folder.mkdir(parents=True)
        self.outside_root.mkdir(parents=True)

        self.admin = create_test_user(is_staff=True, is_superuser=True)
        self.admin.scan_directory = str(self.scan_root)
        self.admin.save(update_fields=["scan_directory"])
        self.client.force_authenticate(user=self.admin)

    def test_pending_folder_diff_excludes_ingested_non_media_private_and_traversal(self) -> None:
        ingested_path = self.folder / "ingested.jpg"
        ingested_path.write_bytes(b"ingested")
        ingested_file = create_test_file(path=str(ingested_path))
        create_test_photo(owner=self.admin, main_file=ingested_file)

        private_path = self.folder / "secret.jpg"
        private_path.write_bytes(b"secret")
        private_file = create_test_file(path=str(private_path))
        create_test_photo(
            owner=self.admin,
            main_file=private_file,
            out_of_library=True,
            hidden=True,
        )

        hidden_path = self.folder / "hidden.jpg"
        hidden_path.write_bytes(b"hidden")
        hidden_file = create_test_file(path=str(hidden_path))
        create_test_photo(owner=self.admin, main_file=hidden_file, hidden=True)

        (self.folder / "notes.txt").write_text("not media", encoding="utf-8")
        (self.folder / ".hidden.jpg").write_bytes(b"dotfile")

        new_img = self.folder / "fresh.jpg"
        new_img.write_bytes(b"fresh-image")
        new_vid = self.folder / "clip.mp4"
        new_vid.write_bytes(b"0123456789")

        outside_secret = self.outside_root / "leak.jpg"
        outside_secret.write_bytes(b"outside")
        symlink_path = self.folder / "escape.jpg"
        try:
            os.symlink(outside_secret, symlink_path)
        except OSError:
            pass

        with patch(
            "api.views.windows_folders.being_written",
            side_effect=lambda p: p.endswith("clip.mp4"),
        ):
            res = self.client.get(
                "/api/windows/folders/pending/",
                {"path": str(self.folder)},
            )

        self.assertEqual(res.status_code, 200, res.content)
        names = [item["name"] for item in res.json()["items"]]
        self.assertEqual(set(names), {"fresh.jpg", "clip.mp4"})
        by_name = {item["name"]: item for item in res.json()["items"]}
        self.assertEqual(by_name["fresh.jpg"]["kind"], "image")
        self.assertFalse(by_name["fresh.jpg"]["is_writing"])
        self.assertEqual(by_name["clip.mp4"]["kind"], "video")
        self.assertTrue(by_name["clip.mp4"]["is_writing"])
        self.assertTrue(by_name["fresh.jpg"]["id"].startswith("pending-"))

        traversal = self.client.get(
            "/api/windows/folders/pending/",
            {"path": str(self.folder / ".." / ".." / "outside")},
        )
        self.assertEqual(traversal.status_code, 403)

        door = self.client.get(
            "/api/windows/folders/pending/",
            {"path": str(self.folder)},
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(door.status_code, 403)

    def test_pending_stream_supports_range_and_blocks_private_and_other_users(self) -> None:
        media = self.folder / "demo.mp4"
        media.write_bytes(b"0123456789abcdef")

        private_path = self.folder / "vault_src.mp4"
        private_path.write_bytes(b"private-bytes")
        private_file = create_test_file(path=str(private_path))
        create_test_photo(
            owner=self.admin,
            main_file=private_file,
            out_of_library=True,
            hidden=True,
        )

        res = self.client.get(
            "/api/windows/folders/pending/stream/",
            {"path": str(media)},
            HTTP_RANGE="bytes=2-5",
        )
        self.assertEqual(res.status_code, 206)
        self.assertEqual(res["Content-Range"], "bytes 2-5/16")
        self.assertEqual(res["Accept-Ranges"], "bytes")
        self.assertEqual(b"".join(res.streaming_content), b"2345")

        private_res = self.client.get(
            "/api/windows/folders/pending/stream/",
            {"path": str(private_path)},
        )
        self.assertEqual(private_res.status_code, 404)
        self.assertEqual(private_res["Cache-Control"], "no-store")

        door_res = self.client.get(
            "/api/windows/folders/pending/stream/",
            {"path": str(media)},
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(door_res.status_code, 403)

        other = create_test_user()
        self.client.force_authenticate(user=other)
        other_res = self.client.get(
            "/api/windows/folders/pending/stream/",
            {"path": str(media)},
        )
        self.assertEqual(other_res.status_code, 403)

    def test_fast_ingest_skips_heavy_ai_and_independently_controls_hdr_probe(self) -> None:
        photo = create_test_photo(owner=self.admin, video=True)
        photo.video_color_transfer = None
        photo.save(update_fields=["video_color_transfer"])

        with (
            override_config(FAST_INGEST_ONLY=True, FAST_INGEST_PROBE_HDR=True),
            patch.object(scan_jobs.color, "can_probe", return_value=True),
            patch.object(scan_jobs, "enqueue_followup") as enqueue_followup,
            patch.object(scan_jobs, "enqueue_chain") as enqueue_chain,
            patch.object(scan_jobs, "_queue_burst_followup") as burst_followup,
        ):
            scan_jobs._queue_followup_jobs(self.admin, full_scan=False, scan_missing=False)
            queued_types = [call.args[1] for call in enqueue_followup.call_args_list]
            self.assertIn(LongRunningJob.JOB_PROBE_VIDEOS, queued_types)
            self.assertNotIn(LongRunningJob.JOB_ADD_GEOLOCATION, queued_types)
            enqueue_chain.assert_not_called()
            burst_followup.assert_not_called()

        with (
            override_config(FAST_INGEST_ONLY=True, FAST_INGEST_PROBE_HDR=False),
            patch.object(scan_jobs.color, "can_probe", return_value=True),
            patch.object(scan_jobs, "enqueue_followup") as enqueue_followup,
            patch.object(scan_jobs, "enqueue_chain") as enqueue_chain,
        ):
            scan_jobs._queue_followup_jobs(self.admin, full_scan=False, scan_missing=False)
            queued_types = [call.args[1] for call in enqueue_followup.call_args_list]
            self.assertNotIn(LongRunningJob.JOB_PROBE_VIDEOS, queued_types)
            enqueue_chain.assert_not_called()

    def test_manual_backfill_dedupes_and_late_night_schedule_respects_toggle(self) -> None:
        create_test_photo(owner=self.admin)

        with patch("api.directory_watcher.ingest_mode.semantic_shares_tagger", return_value=True):
            res1 = self.client.post("/api/windows/ingest-mode/backfill/")
            self.assertEqual(res1.status_code, 200, res1.content)
            self.assertGreaterEqual(res1.json()["total_queued"], 1)

            res2 = self.client.post("/api/windows/ingest-mode/backfill/")
            self.assertEqual(res2.status_code, 200, res2.content)
            self.assertEqual(res2.json()["total_queued"], 0)

        door_res = self.client.post(
            "/api/windows/ingest-mode/backfill/",
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(door_res.status_code, 403)

        with override_config(AI_ENRICH_SCHEDULE_ENABLED=False):
            ingest_mode.sync_ai_enrich_schedule()
            self.assertFalse(
                TaskSchedule.objects.filter(func=ingest_mode.SCHEDULED_AI_ENRICH).exists()
            )
            self.assertEqual(
                ingest_mode.scheduled_ai_backfill(timezone.now()),
                {"ran": False, "reason": "disabled"},
            )

        patch_res = self.client.patch(
            "/api/windows/ingest-mode/",
            {
                "fast_ingest_only": True,
                "fast_ingest_probe_hdr": False,
                "ai_enrich_schedule_enabled": True,
                "ai_enrich_schedule_hour": 2,
            },
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200, patch_res.content)
        self.assertTrue(patch_res.json()["fast_ingest_only"])
        self.assertFalse(patch_res.json()["fast_ingest_probe_hdr"])
        self.assertTrue(
            TaskSchedule.objects.filter(func=ingest_mode.SCHEDULED_AI_ENRICH).exists()
        )
        when = datetime.datetime(2026, 12, 29, 2, 0, tzinfo=datetime.UTC)
        with override_config(AI_ENRICH_SCHEDULE_ENABLED=True, AI_ENRICH_LAST_RUN_DATE=""):
            first = ingest_mode.scheduled_ai_backfill(when)
            self.assertTrue(first["ran"])
            second = ingest_mode.scheduled_ai_backfill(when)
            self.assertEqual(second, {"ran": False, "reason": "already_ran_today"})
