import json
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch
from django.test import TestCase, override_settings
from rest_framework.test import APITestCase
from api.ai_restore import comfyui_launcher as launcher, config
from api.models import LongRunningJob
from api.tests.utils import create_test_user


class LauncherTests(TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        override = override_settings(BASE_DATA=Path(self.temp.name))
        override.enable()
        self.addCleanup(override.disable)
        env = patch.dict("os.environ", {}, clear=True)
        env.start()
        self.addCleanup(env.stop)

    def state(self):
        with launcher._lock():
            launcher._write({"pid": 123, "started_at": 1, "last_active_at": 1, "launch_path": "example", "process_created_at": 42})

    def test_config_defaults_and_roundtrip(self):
        self.assertEqual(config.load_config()["comfyui_idle_shutdown_minutes"], 10)
        self.assertEqual(config.load_config()["comfyui_launch_path"], "")
        config.update_config({"comfyui_launch_path": "example", "comfyui_idle_shutdown_minutes": 0})
        self.assertEqual(config.load_config()["comfyui_launch_path"], "example")
        self.assertEqual(config.load_config()["comfyui_idle_shutdown_minutes"], 0)
        with patch.dict("os.environ", {"LUMARCADE_COMFYUI_LAUNCH_PATH": "override"}):
            self.assertEqual(config.load_config()["comfyui_launch_path"], "override")

    def test_manual_online_never_managed_or_stopped(self):
        with patch.object(launcher, "_online", return_value=True), patch.object(launcher, "_launch") as launch, patch.object(launcher, "_terminate_tree") as terminate:
            self.assertTrue(launcher.ensure_comfyui_running()["ready"])
            launcher.maybe_shutdown_idle_comfyui(lambda: False)
            self.assertFalse(launcher._state_path().exists())
            launch.assert_not_called()
            terminate.assert_not_called()

    def test_start_writes_atomic_state(self):
        with patch.object(launcher, "_online", side_effect=[False, True]), patch.object(launcher, "discover_launch_path", return_value="example"), patch.object(launcher, "_launch", return_value=Mock(pid=123)), patch.object(launcher.psutil, "Process") as proc, patch.object(launcher.os, "replace", wraps=launcher.os.replace) as replace:
            proc.return_value.create_time.return_value = 42
            proc.return_value.is_running.return_value = True
            self.assertTrue(launcher.ensure_comfyui_running()["ready"])
            self.assertEqual(json.loads(launcher._state_path().read_text(encoding="utf-8"))["pid"], 123)
            replace.assert_called_once()

    def test_active_sqlite_job_prevents_shutdown(self):
        user = create_test_user()
        LongRunningJob.create_job(user=user, job_type=LongRunningJob.JOB_AI_RESTORE)
        self.state()
        with patch.object(launcher, "_terminate_tree") as terminate, patch.object(launcher.time, "time", return_value=5000):
            launcher.maybe_shutdown_idle_comfyui(launcher.has_active_restore_jobs)
            terminate.assert_not_called()
            self.assertEqual(launcher._read()["last_active_at"], 5000)

    def test_idle_managed_tree_stopped(self):
        self.state()
        with patch.object(launcher, "_owned", return_value=True), patch.object(launcher, "_terminate_tree") as terminate, patch.object(launcher.time, "time", return_value=5000):
            launcher.maybe_shutdown_idle_comfyui(lambda: False)
            terminate.assert_called_once()
            self.assertFalse(launcher._state_path().exists())


@override_settings(PRIVATE_DOOR_PORT=8001)
class LauncherAPITests(APITestCase):
    def test_permissions_and_private_door(self):
        url = "/api/windows/optional-components/comfyui/start/"
        with patch.object(launcher, "ensure_comfyui_running") as start:
            self.assertEqual(self.client.post(url, {}, format="json").status_code, 401)
            user = create_test_user()
            self.client.force_authenticate(user=user)
            self.assertEqual(self.client.post(url, {}, format="json").status_code, 403)
            user.is_staff = True
            user.save(update_fields=["is_staff"])
            self.assertEqual(self.client.post(url, {}, format="json", SERVER_PORT="8001").status_code, 403)
            with patch("api.vault.middleware._grant_valid", return_value=True):
                self.assertEqual(self.client.post(url, {}, format="json", SERVER_PORT="8001").status_code, 403)
            start.assert_not_called()
            start.return_value = {"ready": True, "can_auto_start": True, "managed_running": True}
            self.assertEqual(self.client.post(url, {}, format="json").status_code, 200)
