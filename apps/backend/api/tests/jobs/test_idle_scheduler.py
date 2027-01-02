"""Tests for the Smart Idle Auto-Scheduler."""

from __future__ import annotations

import tempfile
import time
from unittest import mock

from django.test import TestCase, override_settings

from api.jobs import idle_scheduler


class IdleSchedulerTest(TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        override = override_settings(BASE_DATA=self.tmp.name)
        override.enable()
        self.addCleanup(override.disable)
        idle_scheduler._last_record_mono = 0.0

    def test_learns_quiet_hours_from_activity_histogram(self) -> None:
        hits = [0.0] * 24
        # Heavy daytime/evening usage (10:00..23:00), quiet overnight (00:00..08:00).
        for h in range(10, 24):
            hits[h] = 20.0
        quiet = idle_scheduler.learned_quiet_hours(hits)
        for h in range(0, 9):
            self.assertIn(h, quiet)
        for h in range(10, 24):
            self.assertNotIn(h, quiet)

    def test_yields_while_user_recently_active_and_stops_yielding_when_idle(self) -> None:
        now = time.time()
        idle_scheduler.record_user_activity(now_ts=now, force=True)
        self.assertTrue(idle_scheduler.should_yield_for_user(now_ts=now + 60))
        self.assertFalse(idle_scheduler.should_yield_for_user(now_ts=now + 600))

    def test_update_settings_and_reset_learning(self) -> None:
        idle_scheduler.record_user_activity(force=True)
        status = idle_scheduler.update_settings(
            {"idle_minutes": 45, "yield_on_active": False, "reset_learning": True}
        )
        self.assertEqual(status["idle_minutes"], 45)
        self.assertFalse(status["yield_on_active"])
        self.assertEqual(sum(status["hourly_hits"]), 0.0)

    def test_tick_triggers_only_when_idle_enough(self) -> None:
        now = time.time()
        idle_scheduler.record_user_activity(now_ts=now, force=True)
        with mock.patch.object(idle_scheduler, "_enqueue_idle_tasks", return_value=True) as enq:
            # Too soon (5 min idle < 30 min threshold)
            self.assertFalse(idle_scheduler.tick_idle_scheduler(now_ts=now + 300))
            enq.assert_not_called()
            # Extended idle (90 min) triggers maintenance
            self.assertTrue(idle_scheduler.tick_idle_scheduler(now_ts=now + 5400))
            enq.assert_called_once()

    def test_enqueue_idle_tasks_real_imports_and_enqueues_all_configured_tasks(
        self,
    ) -> None:
        from api.directory_watcher import scan_faces, scan_photos
        from api.faces.classify import cluster_all_faces
        from api.review.scanner import run_idle_review_batch
        from api.search.embedding_jobs import batch_calculate_clip_embedding
        from api.tests.utils import create_test_user

        create_test_user(username="idle-user", scan_directory=self.tmp.name)
        state = idle_scheduler.load_state()
        state["tasks"] = {
            "scan_photos": True,
            "scan_faces": True,
            "cluster_faces": True,
            "ai_enrichment": True,
            "aigc_nsfw_scan": True,
        }
        pending_qs = mock.Mock()
        pending_qs.exists.return_value = True

        with (
            mock.patch("api.jobs.queue.enqueue_task") as enqueue_mock,
            mock.patch(
                "api.directory_watcher.ingest_mode.pending_ai_counts",
                return_value={"clip": 2},
            ),
            mock.patch(
                "api.review.scanner.pending_review_photos",
                return_value=pending_qs,
            ),
        ):
            result = idle_scheduler._enqueue_idle_tasks(state, now=12345.0)

        self.assertTrue(result)
        enqueued_funcs = [call.args[0] for call in enqueue_mock.call_args_list]
        self.assertEqual(
            enqueued_funcs,
            [
                scan_photos,
                scan_faces,
                cluster_all_faces,
                batch_calculate_clip_embedding,
                run_idle_review_batch,
            ],
        )
        saved = idle_scheduler.load_state()
        self.assertEqual(saved["last_auto_run_ts"], 12345.0)
        self.assertEqual(
            saved["last_auto_run_summary"],
            "ai_enrichment, aigc_nsfw_scan, cluster_faces, scan_faces, scan_photos",
        )

    def test_tick_idle_scheduler_invokes_real_enqueue_without_mocking_helper(
        self,
    ) -> None:
        from api.directory_watcher import scan_faces, scan_photos
        from api.faces.classify import cluster_all_faces
        from api.tests.utils import create_test_user

        create_test_user(username="idle-tick-user", scan_directory=self.tmp.name)
        now = time.time()
        idle_scheduler.record_user_activity(now_ts=now, force=True)
        idle_scheduler.update_settings(
            {
                "tasks": {
                    "scan_photos": True,
                    "scan_faces": True,
                    "cluster_faces": True,
                    "ai_enrichment": False,
                    "aigc_nsfw_scan": False,
                }
            }
        )

        with (
            mock.patch("api.jobs.queue.enqueue_task") as enqueue_mock,
            mock.patch(
                "api.ai_restore.comfyui_launcher.maybe_shutdown_idle_comfyui"
            ),
        ):
            self.assertTrue(idle_scheduler.tick_idle_scheduler(now_ts=now + 5400))

        enqueued_funcs = [call.args[0] for call in enqueue_mock.call_args_list]
        self.assertEqual(enqueued_funcs, [scan_photos, scan_faces, cluster_all_faces])
