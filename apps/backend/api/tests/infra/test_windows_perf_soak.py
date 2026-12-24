from __future__ import annotations

import json
import os
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from django.test import SimpleTestCase

from scripts import windows_perf_soak as perf


class _MockReadOnlyHandler(BaseHTTPRequestHandler):
    seen_methods: list[str] = []
    fail_paths: set[str] = set()

    def do_GET(self) -> None:  # noqa: N802
        self.__class__.seen_methods.append("GET")
        if self.path in self.__class__.fail_paths:
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b'{"status":"error"}')
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"status":"ok"}')

    def log_message(self, format: str, *args: object) -> None:
        return


class WindowsPerfSoakTest(SimpleTestCase):
    def setUp(self) -> None:
        _MockReadOnlyHandler.seen_methods = []
        _MockReadOnlyHandler.fail_paths = set()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockReadOnlyHandler)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_soak_24h_mode_defaults(self) -> None:
        args = perf.parse_args(["--mode", "soak-24h"])
        self.assertEqual(args.mode, "soak-24h")
        self.assertEqual(args.duration, 86400.0)
        self.assertEqual(args.interval, 60.0)

    def test_smoke_sampling_writes_json_and_markdown_read_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            args = perf.parse_args(
                [
                    "--mode",
                    "smoke",
                    "--base-url",
                    f"http://127.0.0.1:{self.port}",
                    "--pid",
                    str(os.getpid()),
                    "--endpoints",
                    "/api/healthz/ready",
                    "/api/sitesettings/",
                    "--duration",
                    "1.0",
                    "--interval",
                    "0.01",
                    "--max-samples",
                    "3",
                    "--output-dir",
                    str(out_dir),
                ]
            )
            report = perf.run_sampling(args)

            self.assertEqual(report["meta"]["sample_count"], 3)
            self.assertEqual(set(_MockReadOnlyHandler.seen_methods), {"GET"})
            self.assertGreater(report["summary"]["rss_mb"]["min"], 0.0)
            self.assertGreaterEqual(report["summary"]["handles"]["min"], 0.0)
            self.assertEqual(
                report["summary"]["endpoints"]["/api/healthz/ready"]["ok_count"], 3
            )
            self.assertEqual(
                report["summary"]["endpoints"]["/api/sitesettings/"]["error_count"], 0
            )

            json_files = list(out_dir.glob("perf-soak-smoke-*.json"))
            md_files = list(out_dir.glob("perf-soak-smoke-*.md"))
            self.assertEqual(len(json_files), 1)
            self.assertEqual(len(md_files), 1)

            parsed = json.loads(json_files[0].read_text(encoding="utf-8"))
            self.assertEqual(parsed["meta"]["sample_count"], 3)
            md_text = md_files[0].read_text(encoding="utf-8")
            self.assertIn("## Process Stability", md_text)
            self.assertIn("## Read-Only Endpoint Latency", md_text)

    def test_error_endpoint_is_recorded_without_crashing(self) -> None:
        _MockReadOnlyHandler.fail_paths = {"/api/broken/"}
        args = perf.parse_args(
            [
                "--mode",
                "smoke",
                "--base-url",
                f"http://127.0.0.1:{self.port}",
                "--endpoints",
                "/api/broken/",
                "--duration",
                "0.5",
                "--interval",
                "0.01",
                "--max-samples",
                "2",
            ]
        )
        report = perf.run_sampling(args)
        ep = report["summary"]["endpoints"]["/api/broken/"]
        self.assertEqual(ep["count"], 2)
        self.assertEqual(ep["ok_count"], 0)
        self.assertEqual(ep["error_count"], 2)
