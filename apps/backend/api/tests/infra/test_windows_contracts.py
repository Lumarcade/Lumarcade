import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase
from django.urls import URLPattern, get_resolver, resolve

from api.ai_restore import comfyui_client, config
from api.tests.vault import test_private_door


class WindowsContracts(SimpleTestCase):
    def test_static_routes(self):
        seen = set()
        for item in get_resolver().url_patterns:
            path = str(item.pattern)
            if not isinstance(item, URLPattern) or not path.startswith("api/") or "<" in path:
                continue
            with self.subTest(path=path):
                self.assertIs(resolve("/" + path).func, item.callback)
                self.assertNotIn(path, seen)
            seen.add(path)
        self.assertTrue({"api/windows/smart-pick/", "api/windows/cleanup/", "api/windows/blind-box/", "api/windows/year-compare/", "api/photos/video-date-repair/", "api/photos/ocr-drawer/", "api/photos/roam/", "api/vault/roam/", "api/access/", "api/db-backup/"} <= seen)

    def test_extension_routes(self):
        from librephotos import windows_urls

        for group in (windows_urls.LOCAL_TOOLS, windows_urls.AI_RESTORE, windows_urls.PRIVATE_SPACE):
            self.assertTrue(group)
            for route in group:
                url = str(route.pattern).replace("<uuid:photo_id>", "00000000-0000-0000-0000-000000000001")
                url = url.replace("<str:job_id>", "sample").replace("<str:component_id>", "cloudflared")
                url = url.replace("<str:image_hash>", "sample")
                url = url.replace("<int:item_id>", "1").replace("<int:album_id>", "1")
                self.assertIs(resolve("/" + url).func, route.callback)

    def test_public_report_rejects_identifying_details(self):
        from api.runtime.release_guard import notes

        for n in range(10):
            for sample in [f"person{n}@example.test", f"192.168.0.{n}", f"C:/demo/{n}"]:
                with self.subTest(sample=sample), self.assertRaises(ValueError):
                    notes(sample, "diagnostics")

    @patch.object(comfyui_client.time, "sleep")
    @patch.object(comfyui_client.requests, "post")
    @patch.object(comfyui_client.requests, "get")
    def test_history_recovers_without_resubmission(self, get, post, sleep):
        from unittest.mock import Mock

        success = Mock(ok=True)
        output = {"filename": "sample.webp"}
        success.json.return_value = {"job": {"outputs": {"1": {"images": [output]}}}}
        for error in (comfyui_client.requests.Timeout, comfyui_client.requests.ConnectionError):
            for count in range(1, 5):
                get.side_effect = [error()] * count + [success]
                if count == 4:
                    with self.assertRaises(comfyui_client.ComfyUIError):
                        comfyui_client.poll_until_done("http://localhost", "job", 120)
                else:
                    self.assertEqual(comfyui_client.poll_until_done("http://localhost", "job", 120), output)
        post.assert_not_called()

    def test_preserve_config(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "config.json"
            path.write_text('{"workflow_json":"{}", "extension":3}')
            with patch.object(config, "_config_path", return_value=path):
                config._save_config(config.load_config())
                self.assertEqual(json.loads(path.read_text())["extension"], 3)
                self.assertEqual(config.load_config()["workflow_json"], "{}")
                self.assertTrue(path.with_suffix(".json.bak").exists())
                path.write_text("{")
                with self.assertRaises(ValueError):
                    config._save_config({})
                self.assertEqual(path.read_text(), "{")

    @patch.object(comfyui_client.requests, "get")
    def test_vhs(self, get):
        template = config.DEFAULT_WORKFLOW_TEMPLATE
        nodes = {node["class_type"]: {"input":{"required":{}}} for node in template.values()}
        for kind, key in [("VHS_LoadVideo","custom_height"),("VHS_LoadVideo","custom_width"),("VHS_VideoCombine","pingpong")]:
            nodes[kind]["input"]["required"][key] = ["INT"]
        get.return_value.json.return_value = nodes
        comfyui_client.check_workflow("http://localhost", template)
        nodes.clear()
        with self.assertRaises(ValueError):
            comfyui_client.check_workflow("http://localhost", template)

    def test_audit_does_not_write(self):
        from io import StringIO
        from unittest.mock import MagicMock

        from django.core.management import call_command

        from api.management.commands import make_grid_squares as grid

        output = StringIO()
        with patch.object(grid.Thumbnail, "objects") as objects, patch.object(grid, "render") as render:
            query = objects.filter.return_value.select_related.return_value.order_by.return_value
            query.iterator.return_value = [MagicMock()]
            render.does_static_thumbnail_exist.return_value = False
            call_command("make_grid_squares", audit=True, stdout=output)
            render.create_static_thumbnails.assert_not_called()
            self.assertIn("missing or corrupt: 1", output.getvalue())


class TimelineBenchmark(test_private_door.PrivateDoorTest):
    def test_timeline_latency(self):
        import os
        import statistics
        import time

        timings = []
        for _ in range(11):
            start = time.perf_counter()
            response = self.client.get(self.day_url)
            timings.append((time.perf_counter() - start) * 1000)
            self.assertEqual(self.day_ids(response), [str(self.library.pk)])
        if output := os.getenv("LUMARCADE_TEST_METRICS"):
            with Path(output).open("a", encoding="utf-8") as stream:
                stream.write(json.dumps({"timeline_ms": statistics.median(timings[1:])}) + "\n")
