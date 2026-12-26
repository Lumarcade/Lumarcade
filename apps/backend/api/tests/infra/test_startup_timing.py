import os
import threading
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase

from librephotos import standalone as app


class StartupTiming(SimpleTestCase):
    def test_lock_backup_migration_and_door_before_serving(self):
        events = []
        startup = MagicMock(fresh=True, cancelled=False)
        startup.claim.port = 8000
        self.enterContext(patch.dict(os.environ, BASE_DATA="unused"))
        for name in ("_already_running", "_take_children_down_with_us", "_take_address",
                     "offer_own_computer", "offer_desktop_app", "enable_updater", "child_command"):
            self.enterContext(patch.object(app, name, return_value=False))
        self.enterContext(patch.object(app, "Path"))
        self.enterContext(patch.object(app.subprocess, "Popen"))
        with (
            patch.object(app.instance_lock, "acquire", side_effect=lambda _: events.append("lock") or True),
            patch.object(app, "run_startup_step", side_effect=lambda cmd, *_: events.append(cmd[0]) or []),
            patch.object(app, "_start_services", side_effect=lambda *_: events.append("services")),
            patch.object(app, "_start_private_door", side_effect=lambda *_: events.append(os.environ["PRIVATE_DOOR_PORT"])),
            patch.object(app, "_serve", side_effect=lambda *_: events.append("serve")),
            patch("builtins.print") as log,
        ):
            app.run_server("127.0.0.1", 8000, False, False, startup, 8001)
        self.assertEqual(events, ["lock", "backup_database", "migrate", "services", "8001", "serve"])
        for stage in ("instance-lock", "backup-if-pending", "migrate", "django-and-services", "private-door"):
            self.assertIn(f"[startup] {stage}:", str(log.call_args_list))

    def test_private_bind_failure_blocks_main_server(self):
        with (
            patch.dict(os.environ, PRIVATE_DOOR_PORT="8001"),
            patch("uvicorn.Server") as server,
            patch.object(app.threading, "Thread") as thread,
        ):
            server.return_value.started = False
            thread.return_value.is_alive.return_value = False
            with self.assertRaises(app.StartupError):
                app._start_private_door("127.0.0.1", MagicMock(claim=None))
            self.assertTrue(server.return_value.should_exit)

    def test_index_only_after_http(self):
        self.assertNotIn(["build_similarity_index"], app.STARTUP_COMMANDS)
        startup = MagicMock(cancelled=False, started_at=0)
        stopped = threading.Event()
        with (
            patch.object(app.first_start, "finish"),
            patch.object(app, "reopen_for_others"),
            patch("api.directory_watcher.drive_watch.start"),
            patch.object(app, "_queue_similarity_index") as queue,
            patch.dict(os.environ, BASE_DATA="unused"),
        ):
            stopped.set()
            app._say_when_running(MagicMock(started=False), "", startup, stopped)
            queue.assert_not_called()
            stopped.clear()
            app._say_when_running(MagicMock(started=True), "", startup, stopped)
            queue.assert_called_once()
