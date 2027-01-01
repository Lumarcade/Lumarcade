"""Targeted tests for cross-process idle recognition progress & isolation."""

from __future__ import annotations

import json
import tempfile
import time
from pathlib import Path
from unittest import mock

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from api.jobs import idle_scheduler
from api.models import Photo
from api.review import scanner
from api.tests.utils import create_test_user

PORT = 8001


@override_settings(PRIVATE_DOOR_PORT=PORT)
class IdleRecognitionStatusTest(APITestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        override = override_settings(BASE_DATA=self.tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        idle_scheduler._last_record_mono = 0.0
        self.user = create_test_user()
        self.other = create_test_user()
        self.admin = create_test_user(is_staff=True, is_superuser=True)
        self.url = "/api/windows/idle-recognition/status/"

    def test_polling_prefix_is_ignored_by_activity_middleware(self) -> None:
        self.assertTrue(self.url.startswith(idle_scheduler.IGNORED_PREFIXES))
        with mock.patch.object(idle_scheduler, "record_user_activity") as record:
            middleware = idle_scheduler.IdleActivityMiddleware(lambda _req: "ok")
            request = mock.Mock(path=self.url)
            self.assertEqual(middleware(request), "ok")
            record.assert_not_called()

    def test_stale_heartbeat_expires_to_inactive(self) -> None:
        now = time.time()
        idle_scheduler.write_idle_recognition_state(
            active=True,
            stage="aigc",
            user_id=self.user.id,
            processed=2,
            total=10,
            remaining=8,
            now_ts=now - idle_scheduler.IDLE_RECOGNITION_STALE_SEC - 5.0,
        )
        state = idle_scheduler.read_idle_recognition_state(now_ts=now)
        self.assertFalse(state["active"])
        self.client.force_authenticate(user=self.user)
        resp = self.client.get(self.url)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(
            resp.json(),
            {
                "active": False,
                "stage": None,
                "processed": 0,
                "total": 0,
                "remaining": 0,
                "updated_at": None,
                "pending_count": 0,
                "last_auto_run_at": None,
                "last_auto_run_summary": "",
            },
        )

    def test_cross_user_and_admin_visibility_without_leaking_user_id(self) -> None:
        now = time.time()
        idle_scheduler.write_idle_recognition_state(
            active=True,
            stage="video_frames",
            user_id=self.user.id,
            processed=3,
            total=12,
            remaining=9,
            now_ts=now,
        )

        # Unauthenticated rejected
        resp = self.client.get(self.url)
        self.assertIn(resp.status_code, (401, 403))

        # Owner sees active progress without user_id
        self.client.force_authenticate(user=self.user)
        owner_data = self.client.get(self.url).json()
        self.assertTrue(owner_data["active"])
        self.assertEqual(owner_data["stage"], "video_frames")
        self.assertEqual(owner_data["processed"], 3)
        self.assertEqual(owner_data["total"], 12)
        self.assertEqual(owner_data["remaining"], 9)
        self.assertNotIn("user_id", owner_data)

        # Other non-admin user sees inactive
        self.client.force_authenticate(user=self.other)
        other_data = self.client.get(self.url).json()
        self.assertFalse(other_data["active"])
        self.assertEqual(other_data["processed"], 0)
        self.assertEqual(other_data["total"], 0)
        self.assertEqual(other_data["remaining"], 0)

        # Admin sees non-sensitive progress without user_id
        self.client.force_authenticate(user=self.admin)
        admin_data = self.client.get(self.url).json()
        self.assertTrue(admin_data["active"])
        self.assertEqual(admin_data["stage"], "video_frames")
        self.assertNotIn("user_id", admin_data)

    def test_private_door_8001_blocks_endpoint_locked_and_unlocked(self) -> None:
        idle_scheduler.write_idle_recognition_state(
            active=True,
            stage="nsfw",
            user_id=self.user.id,
            processed=1,
            total=4,
            remaining=3,
        )
        self.client.force_authenticate(user=self.user)

        # Locked private door
        resp_locked = self.client.get(self.url, SERVER_PORT=str(PORT))
        self.assertEqual(resp_locked.status_code, 403)

        # Unlocked private door
        self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": "correct horse battery"},
            content_type="application/json",
        )
        unlock = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": "correct horse battery"},
            content_type="application/json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(unlock.status_code, 200)
        self.client.cookies["vault_grant"] = str(unlock.json()["token"])
        resp_unlocked = self.client.get(self.url, SERVER_PORT=str(PORT))
        self.assertEqual(resp_unlocked.status_code, 403)

    def test_run_idle_review_batch_updates_atomic_state_and_excludes_out_of_library(self) -> None:
        now = timezone.now()
        Photo.objects.create(
            image_hash="idle-lib-1",
            owner=self.user,
            out_of_library=False,
            video=False,
            added_on=now,
        )
        Photo.objects.create(
            image_hash="idle-lib-2",
            owner=self.user,
            out_of_library=False,
            video=True,
            added_on=now,
        )
        Photo.objects.create(
            image_hash="idle-vault-secret",
            owner=self.user,
            out_of_library=True,
            hidden=True,
            added_on=now,
        )

        snapshots: list[dict[str, object]] = []
        orig_write = idle_scheduler.write_idle_recognition_state

        def capture_write(**kwargs):
            payload = orig_write(**kwargs)
            snapshots.append(dict(payload))
            return payload

        with (
            mock.patch.object(idle_scheduler, "write_idle_recognition_state", side_effect=capture_write),
            mock.patch.object(scanner, "scan_photo_review", return_value=mock.Mock(nsfw_status="none")) as scan_mock,
            mock.patch.object(scanner.visual_detectors, "unload_idle_sessions"),
        ):
            result = scanner.run_idle_review_batch(self.user, limit=30)

        self.assertEqual(result["scanned"], 2)
        scanned_hashes = {call.args[0].image_hash for call in scan_mock.call_args_list}
        self.assertEqual(scanned_hashes, {"idle-lib-1", "idle-lib-2"})

        active_snaps = [s for s in snapshots if s.get("active")]
        self.assertGreaterEqual(len(active_snaps), 3)
        # Total must exclude out_of_library=True secret item
        self.assertEqual(active_snaps[0]["total"], 2)
        self.assertEqual(active_snaps[0]["processed"], 0)
        self.assertEqual(active_snaps[-1]["processed"], 2)
        self.assertEqual(active_snaps[-1]["remaining"], 0)
        self.assertTrue(any(s.get("stage") == "video_frames" for s in active_snaps))

        # Final persisted file is atomically cleared and inactive (no leftover .tmp)
        state_path = Path(self.tmp.name) / idle_scheduler.IDLE_RECOGNITION_STATE_FILENAME
        self.assertTrue(state_path.exists())
        final_raw = json.loads(state_path.read_text(encoding="utf-8"))
        self.assertFalse(final_raw["active"])
        self.assertEqual(list(Path(self.tmp.name).glob("*.tmp")), [])

    def test_pending_count_excludes_out_of_library_and_scopes_to_user(self) -> None:
        now = timezone.now()
        Photo.objects.create(image_hash="p-u1-1", owner=self.user, out_of_library=False, added_on=now)
        Photo.objects.create(image_hash="p-u1-vault", owner=self.user, out_of_library=True, hidden=True, added_on=now)
        Photo.objects.create(image_hash="p-u2-1", owner=self.other, out_of_library=False, added_on=now)

        self.client.force_authenticate(user=self.user)
        user_data = self.client.get(self.url).json()
        self.assertEqual(user_data["pending_count"], 1)

        self.client.force_authenticate(user=self.admin)
        admin_data = self.client.get(self.url).json()
        self.assertEqual(admin_data["pending_count"], 2)

    def test_run_now_endpoint_auth_isolation_scoping_and_reentrancy(self) -> None:
        run_now_url = "/api/windows/idle-recognition/run-now/"
        now = timezone.now()
        Photo.objects.create(image_hash="rn-u1", owner=self.user, out_of_library=False, added_on=now)
        Photo.objects.create(image_hash="rn-u2", owner=self.other, out_of_library=False, added_on=now)
        Photo.objects.create(image_hash="rn-vault", owner=self.user, out_of_library=True, hidden=True, added_on=now)

        # Unauthenticated rejected
        resp = self.client.post(run_now_url)
        self.assertIn(resp.status_code, (401, 403))

        # Private door 8001 blocked (locked)
        self.client.force_authenticate(user=self.user)
        resp_locked = self.client.post(run_now_url, SERVER_PORT=str(PORT))
        self.assertEqual(resp_locked.status_code, 403)

        # Private door 8001 blocked (unlocked)
        self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": "correct horse battery"},
            content_type="application/json",
        )
        unlock = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": "correct horse battery"},
            content_type="application/json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(unlock.status_code, 200)
        self.client.cookies["vault_grant"] = str(unlock.json()["token"])
        resp_unlocked = self.client.post(run_now_url, SERVER_PORT=str(PORT))
        self.assertEqual(resp_unlocked.status_code, 403)
        self.client.cookies.pop("vault_grant", None)

        # Regular user triggers only own pending batch
        with mock.patch("api.jobs.queue.enqueue_task") as enqueue_mock:
            user_resp = self.client.post(run_now_url)
            self.assertEqual(user_resp.status_code, 200)
            payload = user_resp.json()
            self.assertTrue(payload["started"])
            self.assertFalse(payload["already_running"])
            self.assertEqual(payload["enqueued_users"], 1)
            self.assertTrue(payload["status"]["active"])
            self.assertEqual(payload["status"]["pending_count"], 1)
            self.assertEqual(enqueue_mock.call_count, 1)
            self.assertEqual(enqueue_mock.call_args.args[1].id, self.user.id)

            # Re-entrant call while active does NOT duplicate enqueue_task
            dup_resp = self.client.post(run_now_url)
            self.assertEqual(dup_resp.status_code, 200)
            dup_payload = dup_resp.json()
            self.assertFalse(dup_payload["started"])
            self.assertTrue(dup_payload["already_running"])
            self.assertEqual(dup_payload["enqueued_users"], 0)
            self.assertEqual(enqueue_mock.call_count, 1)

        # Clear state -> admin triggers system queue (both users with pending items)
        idle_scheduler.clear_idle_recognition_state()
        self.client.force_authenticate(user=self.admin)
        with mock.patch("api.jobs.queue.enqueue_task") as enqueue_mock:
            admin_resp = self.client.post(run_now_url)
            self.assertEqual(admin_resp.status_code, 200)
            admin_payload = admin_resp.json()
            self.assertTrue(admin_payload["started"])
            self.assertEqual(admin_payload["enqueued_users"], 2)
            self.assertEqual(admin_payload["status"]["pending_count"], 2)
            self.assertEqual(enqueue_mock.call_count, 2)
