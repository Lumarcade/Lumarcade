import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from api.jobs import db_backup_job as jobs
from api.models.task_queue import TaskSchedule
from api.tests.utils import create_test_user
from librephotos import recovery as r


class RecoveryPoints(SimpleTestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = root = Path(directory.name) / "instance"
        self.disk = root.parent / "disk"
        self.disk.mkdir()
        self.db = root / r.DATABASE
        self.db.parent.mkdir(parents=True)
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("create table django_migrations (app text, name text)")
            db.execute("insert into django_migrations values ('api', 'initial')")
            db.commit()
        self.secret = root / "protected_media/secret.key"
        self.original = root / "vault/user/private.jpg"
        for item in (self.secret, self.original, root / "ai_restore_config.json"):
            item.parent.mkdir(exist_ok=True, parents=True)
            item.write_bytes(b"sensitive material")
        self.policy = {"target": str(self.disk), "keep": 1}

    def test_complete_encrypted_remote_restore_and_rescue(self):
        root = self.root
        r.backup(root, self.policy)
        self.assertEqual(r.status(root)["sync"], "verified")
        folder = r.remote(root, str(self.disk))
        (name,) = r.points(folder)
        self.assertNotIn(b"sensitive material", (folder / name).read_bytes())
        self.assertNotIn(b"private.jpg", (folder / name).read_bytes())
        self.original.write_bytes(b"after")
        self.secret.write_bytes(b"changed key")
        (root / "ai_restore_config.json").unlink()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("create table later (id integer)")
        r.prepare(root, folder, name)
        self.assertEqual(self.original.read_bytes(), b"after")
        r.recover_at_start(root)
        self.assertEqual(r.status(root)["restore"], "restored")
        for path in (self.original, self.secret, root / "ai_restore_config.json"):
            self.assertEqual(path.read_bytes(), b"sensitive material")
        with closing(sqlite3.connect(self.db)) as db:
            self.assertFalse(
                db.execute(
                    "select name from sqlite_master where name='later'"
                ).fetchall()
            )
        r.backup(root, self.policy)
        self.assertEqual(len(r.points(folder)), 1)
        rescue, daily = r.points(r.local(root))
        self.assertTrue(rescue.startswith("rescue-") and daily.startswith("daily-"))
        r.prepare(root, r.local(root), rescue)
        r.recover_at_start(root)
        self.assertEqual(self.original.read_bytes(), b"after")

    def test_missing_drive_and_bad_remote_copy(self):
        self.disk.rmdir()
        r.backup(self.root, self.policy)
        self.assertEqual(r.status(self.root)["sync"], "offline")
        self.assertFalse(self.disk.exists())
        self.disk.mkdir()
        point = r.snapshot(self.root)
        with patch.object(
            r.shutil, "copyfile", side_effect=lambda src, dest: dest.write_bytes(b"")
        ):
            self.assertEqual(r.sync(self.root, point, str(self.disk), 1), "failed")
        self.assertEqual(r.points(r.remote(self.root, str(self.disk))), [])

    def test_fail_closed_on_version_schema_damage_and_missing_snapshot(self):
        root = self.root
        point = r.snapshot(root)
        with (
            patch.dict(os.environ, IMAGE_TAG="different"),
            self.assertRaises(ValueError),
        ):
            r.prepare(root, point.parent, point.name)
        with (
            patch.object(r, "migrations", side_effect=[{"older"}]),
            self.assertRaises(ValueError),
        ):
            r.prepare(root, point.parent, point.name)
        r.prepare(root, point.parent, point.name)
        self.original.write_bytes(b"live")
        with (
            patch.object(r, "snapshot", side_effect=OSError),
            patch.object(r, "install") as install,
        ):
            r.recover_at_start(root)
            install.assert_not_called()
        self.assertEqual(self.original.read_bytes(), b"live")
        point.write_bytes(point.read_bytes()[:-1])
        with self.assertRaises(ValueError):
            r.prepare(root, point.parent, point.name)
        self.assertFalse((root / r.PENDING).exists())

    def test_interrupted_switch_rolls_back_before_startup(self):
        root = self.root
        point = r.snapshot(root)
        self.original.write_bytes(b"current")
        r.prepare(root, point.parent, point.name)
        replace = Path.replace

        def power_cut(path, target):
            if target == self.db:
                raise KeyboardInterrupt
            return replace(path, target)

        with (
            patch.object(Path, "replace", power_cut),
            self.assertRaises(KeyboardInterrupt),
        ):
            r.recover_at_start(root)
        r.recover_at_start(root)
        self.assertEqual(self.original.read_bytes(), b"current")
        self.assertEqual(r.migrations(self.db), {"initial"})
        self.assertFalse((root / r.JOURNAL).exists())


class RecoveryApi(TestCase):
    url = "/api/db-backup/recovery/"

    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_restricted_to_library_superuser(self):
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.user.is_staff = True
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.user.is_superuser = True
        self.assertEqual(self.client.get(self.url, SERVER_PORT="8001").status_code, 403)

    @patch.object(jobs, "full_support", return_value=True)
    def test_schedule_and_confirmation(self, supported):
        self.user.is_superuser = self.user.is_staff = True
        with tempfile.TemporaryDirectory() as tmp, self.settings(BASE_DATA=tmp):
            for enabled in (True, False):
                data = {"action": "save", "enabled": enabled, "keep": 4, "target": ""}
                result = self.client.post(self.url, data, format="json")
                self.assertEqual(result.status_code, 200)
                jobs.ensure_daily_schedule()
                self.assertEqual(
                    TaskSchedule.objects.filter(func=jobs.DAILY_BACKUP_TASK).exists(),
                    enabled,
                )
            self.assertEqual(jobs.run_daily_backup(), "disabled")
            self.assertEqual(jobs.policy()["keep"], 4)
            for confirm in (False, True):
                with patch.dict(os.environ, LUMARCADE_RECOVERY_HOST=str(os.getpid())):
                    result = self.client.post(
                        self.url,
                        {"action": "restore", "point": "../bad", "confirm": confirm},
                        format="json",
                    )
                self.assertEqual(result.status_code, 400)
            with patch("api.jobs.queue.enqueue_task") as enqueue:
                self.client.post(self.url, {"action": "backup"}, format="json")
                enqueue.assert_called_once_with(jobs.run_full_backup)
