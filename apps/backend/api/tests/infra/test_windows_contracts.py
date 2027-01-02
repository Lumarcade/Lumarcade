import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase
from django.urls import URLPattern, get_resolver, resolve

from api.ai_restore import comfyui_client, config
from api.tests.vault import test_private_door


class WindowsContracts(SimpleTestCase):
    def test_frontend_reads_utf8_with_non_utf8_default(self):
        import builtins
        from django.test import RequestFactory, override_settings
        from librephotos.urls import FrontendView

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "frontend_build").mkdir()
            (root / "frontend_build" / "index.html").write_text(
                "<html><head></head><body>中文 🏔</body></html>", encoding="utf-8"
            )

            def non_utf8_open(file, *args, **kwargs):
                kwargs.setdefault("encoding", "gbk")
                return builtins.open(file, *args, **kwargs)

            with override_settings(BASE_DIR=root / "backend"), patch(
                "librephotos.urls.open", side_effect=non_utf8_open, create=True
            ), patch("librephotos.urls.gallery_indexable", return_value=True):
                response = FrontendView.as_view()(RequestFactory().get("/"))
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Content-Type"], "text/html; charset=utf-8")
            self.assertIn("中文 🏔", response.content.decode("utf-8"))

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
        self.assertTrue({"api/windows/smart-pick/", "api/windows/cleanup/", "api/windows/blind-box/", "api/windows/year-compare/", "api/windows/duplicates/quick-scan/", "api/windows/faces/rebuild/", "api/windows/folders/pending/", "api/windows/folders/pending/stream/", "api/windows/ingest-mode/", "api/windows/ingest-mode/backfill/", "api/photos/video-date-repair/", "api/photos/ocr-drawer/", "api/photos/roam/", "api/vault/roam/", "api/access/", "api/db-backup/"} <= seen)

    def test_extension_routes(self):
        from librephotos import windows_urls

        for group in (windows_urls.LOCAL_TOOLS, windows_urls.AI_RESTORE, windows_urls.PRIVATE_SPACE):
            self.assertTrue(group)
            for route in group:
                url = str(route.pattern).replace("<uuid:photo_id>", "00000000-0000-0000-0000-000000000001")
                url = url.replace("<uuid:pk>", "00000000-0000-0000-0000-000000000001")
                url = url.replace("<str:job_id>", "sample").replace("<str:component_id>", "cloudflared")
                url = url.replace("<str:image_hash>", "sample")
                url = url.replace("<int:item_id>", "1").replace("<int:album_id>", "1")
                url = url.replace("<int:movie_id>", "1").replace("<int:sub_index>", "0")
                self.assertIs(resolve("/" + url).func, route.callback)

    def test_public_report_rejects_identifying_details(self):
        from api.runtime.release_guard import notes

        for n in range(10):
            for sample in [f"person{n}@example.test", f"192.168.0.{n}", f"C:/demo/{n}"]:
                with self.subTest(sample=sample), self.assertRaises(ValueError):
                    notes(sample, "diagnostics")
        notes("升级自 1.9.0.11，含 1.9.0.12 改进", "1.9.0.12")

    def test_release_guard_accepts_lumarcade_and_legacy_packages(self):
        import zipfile
        from api.runtime import release_guard

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            new_zip = root / "lumarcade-1.9.0.12-windows-x64.zip"
            with zipfile.ZipFile(new_zip, "w") as archive:
                archive.writestr("lumarcade/lumarcade.exe", b"MZ")
                archive.writestr("lumarcade/certifi/cacert.pem", b"CERT")
            apk = root / "lumarcade-1.9.0.12-android-arm64.apk"
            apk.write_bytes(b"APK")
            sha = (
                f"{release_guard.digest(new_zip)}  {new_zip.name}\n"
                f"{release_guard.digest(apk)}  {apk.name}\n"
            )
            release_guard.check(
                new_zip,
                new_zip.name,
                sha,
                "统一打包命名",
                "1.9.0.12",
                extra_assets={apk.name: apk},
            )

            old_zip = root / "librephotos-1.9.0.11-windows-x64.zip"
            with zipfile.ZipFile(old_zip, "w") as archive:
                archive.writestr("librephotos/lumarcade.exe", b"MZ")
            old_sha = f"{release_guard.digest(old_zip)}  {old_zip.name}\n"
            release_guard.check(old_zip, old_zip.name, old_sha, "历史兼容", "1.9.0.11")

            for bad_entries in (
                {"lumarcade/data/x": b"1", "lumarcade/lumarcade.exe": b"MZ"},
                {"lumarcade/a.sqlite3": b"1", "lumarcade/lumarcade.exe": b"MZ"},
                {"lumarcade/lumarcade.exe": b"MZ", "librephotos/extra.txt": b"1"},
                {"lumarcade/other.exe": b"MZ"},
            ):
                bad_zip = root / "bad.zip"
                with zipfile.ZipFile(bad_zip, "w") as archive:
                    for name, data in bad_entries.items():
                        archive.writestr(name, data)
                with self.subTest(bad_entries=list(bad_entries)), self.assertRaises(ValueError):
                    release_guard.package(bad_zip)

            with self.assertRaises(ValueError):
                release_guard.check(old_zip, new_zip.name, sha, "不匹配", "1.9.0.12")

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
