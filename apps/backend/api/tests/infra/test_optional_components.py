import hashlib
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from api.optional_components import manager
from api.tests.utils import create_test_user


class _MockPayloadServer:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.server = None
        self.thread = None
        self.port = 0

    def __enter__(self):
        payload = self.payload

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, format, *args):
                return

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, exc, tb):
        if self.server:
            self.server.shutdown()
            self.server.server_close()


class OptionalComponentsTests(APITestCase):
    def setUp(self):
        self.admin = create_test_user(is_admin=True)
        self.regular = create_test_user(is_admin=False)
        manager._states.clear()

    def tearDown(self):
        manager._states.clear()

    @patch("api.optional_components.manager.comfyui_client.check_connection")
    def test_list_and_mock_download_checksum_ready_lifecycle(self, check_conn):
        check_conn.return_value = {"reachable": False, "devices": []}
        payload = b"fake-cloudflared-binary-payload-v1"
        digest = hashlib.sha256(payload).hexdigest()

        with tempfile.TemporaryDirectory() as tmpdir, override_settings(BASE_DATA=tmpdir):
            self.client.force_authenticate(user=self.admin)

            res = self.client.get("/api/optional-components/")
            self.assertEqual(res.status_code, status.HTTP_200_OK)
            by_id = {c["id"]: c for c in res.data["components"]}
            self.assertEqual(by_id["portrait_landmarks"]["status"], "not_installed")
            self.assertEqual(by_id["cloudflared"]["status"], "not_installed")
            self.assertEqual(by_id["comfyui"]["status"], "not_installed")

            with _MockPayloadServer(payload) as srv:
                url = f"http://127.0.0.1:{srv.port}/cloudflared.exe"
                state = manager.start_install(
                    "cloudflared",
                    source_url_override=url,
                    expected_sha256=digest,
                    sync=True,
                )
                self.assertEqual(state["status"], "installed", state["error"])
                invalid = manager.start_install(
                    "portrait_landmarks", source_url_override=url, expected_sha256=digest, sync=True
                )
                self.assertEqual(invalid["status"], "error")
                self.assertIn("Checksum mismatch", invalid["error"])
                invalid_nsfw = manager.start_install(
                    "nsfw_detector", source_url_override=url, expected_sha256=digest, sync=True
                )
                self.assertEqual(invalid_nsfw["status"], "error")
                self.assertIn("Checksum mismatch", invalid_nsfw["error"])
                self.assertFalse(
                    (Path(tmpdir) / "components" / "nsfw_detector" / "nsfw_detector.onnx").exists()
                )
                self.assertTrue(
                    (Path(tmpdir) / "components" / "cloudflared" / "cloudflared.exe").is_file()
                )

                # Bad checksum fails cleanly and cleans up
                manager.uninstall_component("cloudflared")
                bad = manager.start_install(
                    "cloudflared",
                    source_url_override=url,
                    expected_sha256="0" * 64,
                    sync=True,
                )
                self.assertEqual(bad["status"], "error")
                self.assertIn("Checksum mismatch", bad["error"])
                self.assertFalse(
                    (Path(tmpdir) / "components" / "cloudflared" / "cloudflared.exe").exists()
                )

    def test_non_admin_cannot_install_or_delete(self):
        self.client.force_authenticate(user=self.regular)
        res = self.client.post("/api/optional-components/cloudflared/install/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)
        res_del = self.client.delete("/api/optional-components/cloudflared/")
        self.assertEqual(res_del.status_code, status.HTTP_403_FORBIDDEN)

    @patch("api.optional_components.manager.comfyui_client.check_connection")
    def test_comfyui_detects_reachable_service_as_installed(self, check_conn):
        check_conn.return_value = {"reachable": True, "devices": []}
        with tempfile.TemporaryDirectory() as tmpdir, override_settings(BASE_DATA=tmpdir):
            self.client.force_authenticate(user=self.admin)
            res = self.client.get("/api/optional-components/")
            self.assertEqual(res.status_code, status.HTTP_200_OK)
            by_id = {c["id"]: c for c in res.data["components"]}
            self.assertEqual(by_id["comfyui"]["status"], "installed")

    @patch("api.optional_components.manager.comfyui_client.check_connection")
    def test_comfyui_configured_offline_and_unreachable_error(self, check_conn):
        check_conn.return_value = {"reachable": False, "devices": []}
        with tempfile.TemporaryDirectory() as tmpdir, override_settings(BASE_DATA=tmpdir):
            self.client.force_authenticate(user=self.admin)

            # 1) Unconfigured and unreachable -> not_installed
            res = self.client.get("/api/optional-components/")
            by_id = {c["id"]: c for c in res.data["components"]}
            self.assertEqual(by_id["comfyui"]["status"], "not_installed")

            # 2) Configured via ai_restore_config.json while offline -> configured_offline
            cfg_file = Path(tmpdir) / "ai_restore_config.json"
            cfg_file.write_text('{"enabled": true, "comfyui_url": "http://127.0.0.1:8188"}', encoding="utf-8")
            res_cfg = self.client.get("/api/optional-components/")
            by_id_cfg = {c["id"]: c for c in res_cfg.data["components"]}
            self.assertEqual(by_id_cfg["comfyui"]["status"], "configured_offline")

            # 3) Failed check returns structured error code instead of hardcoded English
            state = manager.start_install("comfyui", sync=True)
            self.assertEqual(state["status"], "error")
            self.assertEqual(state["error"], "comfyui_unreachable")

            # 4) Historical comfyui_ready.json without ai_restore_config.json -> configured_offline
            cfg_file.unlink()
            manager._states.clear()
            ready_file = Path(tmpdir) / "components" / "comfyui" / "comfyui_ready.json"
            ready_file.parent.mkdir(parents=True, exist_ok=True)
            ready_file.write_text('{"ready": true}', encoding="utf-8")
            res_ready = self.client.get("/api/optional-components/")
            by_id_ready = {c["id"]: c for c in res_ready.data["components"]}
            self.assertEqual(by_id_ready["comfyui"]["status"], "configured_offline")
