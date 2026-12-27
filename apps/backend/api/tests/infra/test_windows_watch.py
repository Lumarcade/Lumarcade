import tempfile
import time
from pathlib import Path
from unittest.mock import Mock, patch

from constance.test import override_config
from django.test import TestCase
from rest_framework.test import APIClient

from api.directory_watcher import folder_watch, watch_status
from api.management.commands import run_workers
from api.tests.infra.test_standalone import load_build_script
from api.tests.scanning import library_watch
from api.tests.utils import create_test_user
from scripts import windows_build


class PhoneInboxTest(library_watch.WatchedLibraryCase):
    def test_new_picture_reaches_library_from_local_folder(self):
        watch = folder_watch.FolderWatch(
            drives=lambda: (),
            idle=lambda: False,
            place=lambda path: folder_watch.Place.LOCAL,
        )
        self.addCleanup(watch.stop)
        with patch("api.directory_watcher.event_batch.QUIET_SECONDS", 0.5):
            watch.look()
            incoming = self.picture("phone", "image.jpg")
            deadline = time.monotonic() + 25
            while not self.known_files() and time.monotonic() < deadline:
                time.sleep(0.5)
                watch.look()
                self.work()
            self.assertEqual(self.known_files(), [incoming])


class WindowsWatchTests(TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.user = create_test_user(scan_directory=str(self.root / "phone"))
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        for mocker in (
            self.settings(BASE_DATA=folder.name),
            override_config(LIBRARY_WATCH=True),
        ):
            mocker.enable()
            self.addCleanup(mocker.disable)

    def test_explicit_build_inclusion_and_missing_dependency_gate(self):
        windows_build.check_watchdog()
        cmd = load_build_script().nuitka_command(self.root, None, "1.9.0.11")
        self.assertIn("--include-package=watchdog", cmd)
        with patch.object(
            windows_build.importlib, "import_module", side_effect=ImportError
        ):
            with self.assertRaisesRegex(RuntimeError, "requirements"):
                windows_build.check_watchdog()

    @patch("api.views.access.lan.lan_ipv4_addresses", return_value=[])
    def test_no_paths_no_other_users_and_no_private_door(self, addresses):
        self.user.is_staff = self.user.is_superuser = False
        self.assertNotIn("watch", self.client.get("/api/access/").json())
        self.user.is_staff = self.user.is_superuser = True
        response = self.client.get("/api/access/", SERVER_PORT="8001")
        self.assertNotIn("watch", response.json())
        token = watch_status.identity(self.user.pk, self.user.scan_directory)
        watch_status.publish("live", {token: "live", "another": "away"})
        response = self.client.get("/api/access/", SERVER_PORT="8000")
        self.assertEqual(response.json()["watch"]["folders"][0], "live")
        self.assertNotIn("away", response.json()["watch"]["folders"])
        self.assertNotIn("phone", response.content.decode())
        self.assertNotIn("phone", (self.root / watch_status.FILE).read_text())
        with patch.object(watch_status.time, "time", return_value=time.time() + 100):
            self.assertEqual(watch_status.report(self.user)["mode"], "pending")
        with override_config(LIBRARY_WATCH=False):
            self.assertEqual(watch_status.report(self.user)["mode"], "off")

    def test_missing_import_and_runtime_failure_only_pause_listener(self):
        stopped = Mock()
        original = __import__

        def missing(name, globals=None, locals=None, fromlist=(), level=0):
            if name == "api.directory_watcher" and "folder_watch" in fromlist:
                raise ModuleNotFoundError("watchdog")
            return original(name, globals, locals, fromlist, level)

        with patch("builtins.__import__", side_effect=missing):
            run_workers.watch_folders(stopped)
        self.assertEqual(watch_status.report(self.user)["mode"], "missing")
        with patch.object(folder_watch, "run", side_effect=RuntimeError):
            run_workers.watch_folders(stopped)
        self.assertEqual(watch_status.report(self.user)["mode"], "error")
        stopped.set.assert_not_called()

    def test_duplicate_shutdown_releases_native_notification_once(self):
        emitter, release = Mock(), Mock()
        events = folder_watch.FolderEvents(emitter, ended=release)
        events.stop()
        events.stop()
        release.assert_called_once()
        emitter.stop.assert_called_once()

    def test_heartbeat_distinguishes_live_periodic_and_offline(self):
        watch = folder_watch.FolderWatch(drives=lambda: ())
        entry = Mock()
        entry.roots = {
            self.user.scan_directory: Mock(events=Mock(alive=lambda: True)),
            "network": Mock(events=None, place=folder_watch.Place.NETWORK),
            "gone": Mock(events=None, place=folder_watch.Place.AWAY),
        }
        watch._libraries[self.user.pk] = entry
        watch.publish()
        with patch.object(
            watch_status, "library_roots", return_value=list(entry.roots)
        ):
            self.assertEqual(
                watch_status.report(self.user)["folders"], ["live", "periodic", "away"]
            )
