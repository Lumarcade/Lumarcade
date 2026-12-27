"""SCM, task detection, sleep requests and child processes are all simulated."""

import os
import sqlite3
import tempfile
import threading
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, call, patch

from django.test import SimpleTestCase

from api.tests.infra.test_standalone import load_build_script
from librephotos import standalone, windows_service as svc


class ServiceTests(SimpleTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.binary = str(self.root / "program files" / "lumarcade.exe")
        self.args = standalone.parse_args(
            [
                "--data-dir",
                str(self.root),
                "--photos",
                str(self.root / "library"),
                "windows-service",
                "install",
                "--prevent-sleep",
            ]
        )

    @patch.object(svc.subprocess, "run")
    def test_install_and_conflict_refusal(self, run):
        for code in (1, 2):
            run.return_value.returncode = code
            with self.assertRaises(SystemExit):
                svc.manage(self.binary, self.args)
            run.assert_called_once()
            self.assertIn("Get-ScheduledTask", run.call_args.args[0][-1])
            run.reset_mock()
        run.return_value.returncode = 0
        svc.manage(self.binary, self.args)
        probe, create, restart, flag = [c.args[0] for c in run.call_args_list]
        self.assertNotIn("Disable-ScheduledTask", probe[-1])
        self.assertIn("delayed-auto", create)
        self.assertIn("windows-service dispatch", create[4])
        self.assertIn("restart/", restart[-1])
        self.assertEqual(flag[-1], "1")
        self.assertIn("--silent", svc.command(self.binary, self.args, worker=True))

    @patch.object(svc.subprocess, "run")
    def test_control_actions(self, run):
        for action, op in (
            ("start", "start"),
            ("stop", "stop"),
            ("status", "query"),
            ("uninstall", "delete"),
        ):
            self.args.action = action
            svc.manage(self.binary, self.args)
            self.assertEqual(run.call_args.args[0], ["sc.exe", op, svc.NAME])

    def test_awake_resets_on_error(self):
        setter = Mock()
        with self.assertRaises(RuntimeError), svc.awake(True, setter):
            raise RuntimeError
        self.assertEqual(setter.call_args_list, [call(0x80000001), call(0x80000000)])

    @patch.object(svc.subprocess, "Popen")
    def test_clean_handoff_relaunches_but_crash_is_reported(self, popen):
        (self.root / svc.PENDING).touch()
        popen.side_effect = [
            Mock(poll=lambda: 0, returncode=0),
            Mock(poll=lambda: 1, returncode=1),
        ]
        self.assertEqual(
            svc.supervise([self.binary], self.root, threading.Event(), Mock()), 1067
        )
        self.assertEqual(popen.call_count, 2)

    @patch.object(svc.subprocess, "Popen")
    def test_shutdown_waits_for_workers_and_removes_stop_marker(self, popen):
        stop = threading.Event()
        worker = popen.return_value
        worker.poll.side_effect = [None, None, 0]
        states = []

        def report(state):
            states.append(state)
            stop.set()

        worker.wait.side_effect = lambda timeout: self.assertTrue(
            (self.root / f"service-stop-{os.getpid()}").exists()
        )
        self.assertEqual(svc.supervise([self.binary], self.root, stop, report), 0)
        self.assertEqual(states, [svc.RUNNING, svc.STOP_PENDING])
        worker.wait.assert_called_once()
        self.assertFalse(list(self.root.glob("service-stop-*")))

    def test_silent_run_has_no_desktop_and_releases_lock(self):
        lock = Mock()

        def run(host, port, browser, tray, startup, private_port):
            self.assertFalse(browser or tray)
            self.assertTrue(startup.silent)
            startup.lock = lock

        with (
            patch.object(standalone, "run_server", side_effect=run),
            patch.object(standalone, "_hide_child_consoles"),
            patch.object(
                standalone, "prepare_environment", return_value=str(self.root)
            ),
            patch.object(standalone, "_report_failure") as alert,
        ):
            standalone.main(["run", "--silent"])
            alert.assert_not_called()
        lock.release.assert_called_once()

    def test_checkpoint_and_worker_marker_cleanup(self):
        db = self.root / svc.DATABASE
        db.parent.mkdir()
        with closing(sqlite3.connect(db)) as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("CREATE TABLE sample (id INTEGER)")
            with patch("django.db.connections.close_all") as close:
                svc.flush_database(self.root)
                close.assert_called_once()
            self.assertEqual(
                connection.execute("PRAGMA integrity_check").fetchone(), ("ok",)
            )
        marker = self.root / "workers.stop"
        worker = Mock()
        worker.poll.return_value = 0
        with patch.object(standalone, "workers_stop_file", return_value=str(marker)):
            standalone._stop_workers(worker)
        worker.wait.assert_called_once()
        self.assertFalse(marker.exists())

    def test_service_in_compiler_arguments(self):
        args = load_build_script().nuitka_command(self.root, None, "1.9.0.11")
        self.assertIn("--include-module=librephotos.windows_service", args)
