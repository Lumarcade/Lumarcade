import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from api.models.thumbnail import GRID_SQUARE_DIR, Thumbnail
from api.tests.utils import create_test_photo, create_test_user


class TestDiagnostics(APITestCase):
    url = "/api/diagnostics/"

    def _auth_admin(self):
        user = create_test_user()
        user.is_staff = True
        self.client.force_authenticate(user=user)
        return user

    def test_denied(self):
        for user in [None, create_test_user()]:
            self.client.force_authenticate(user=user)
            for suffix in ["", "?export=1"]:
                self.assertIn(self.client.get(self.url + suffix).status_code, [401, 403])

    @patch("api.views.diagnostics.listening", return_value=False)
    def test_admin_and_optional_comfyui_offline_keeps_library_healthy(self, _listener):
        self._auth_admin()
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / GRID_SQUARE_DIR).mkdir(parents=True, exist_ok=True)
            with override_settings(MEDIA_ROOT=tmp):
                data = self.client.get(self.url).json()
                self.assertTrue(data["数据库迁移完成"])
                self.assertFalse(data["AI 默认端口监听"])
                self.assertTrue(data["普通图库运行健康"])
                self.assertTrue(all(isinstance(value, bool) for value in data.values()))
                result = self.client.get(self.url + "?export=1")
                self.assertEqual(data, result.json())
                self.assertIn("attachment", result["Content-Disposition"])
                self.assertIn("no-store", result["Cache-Control"])

    @patch("api.views.diagnostics.listening", return_value=False)
    def test_missing_grid_thumbnail_and_recovery_recheck(self, _listener):
        user = self._auth_admin()
        photo = create_test_photo(owner=user)
        Thumbnail.objects.update_or_create(
            photo=photo,
            defaults={"square_thumbnail_250": f"{GRID_SQUARE_DIR}/missing.webp"},
        )
        with tempfile.TemporaryDirectory() as tmp:
            grid_dir = Path(tmp) / GRID_SQUARE_DIR
            grid_dir.mkdir(parents=True, exist_ok=True)
            with override_settings(MEDIA_ROOT=tmp):
                before = self.client.get(self.url).json()
                self.assertFalse(before["网格缩略图完整"])
                self.assertFalse(before["普通图库运行健康"])

                (grid_dir / "missing.webp").write_bytes(b"webp")
                after = self.client.get(self.url).json()
                self.assertTrue(after["网格缩略图完整"])
                self.assertTrue(after["普通图库运行健康"])

    @patch("api.views.diagnostics.listening", return_value=False)
    def test_unwritable_backup_dir_and_recovery_recheck(self, _listener):
        self._auth_admin()
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / GRID_SQUARE_DIR).mkdir(parents=True, exist_ok=True)
            fake_db = Path(tmp) / "db.sqlite3"
            with (
                override_settings(MEDIA_ROOT=tmp),
                patch("api.views.diagnostics.sqlite_file", return_value=fake_db),
            ):
                with patch("api.views.diagnostics._dir_writable", return_value=False):
                    before = self.client.get(self.url).json()
                    self.assertFalse(before["备份目录可写"])
                    self.assertFalse(before["普通图库运行健康"])

                with patch("api.views.diagnostics._dir_writable", return_value=True):
                    after = self.client.get(self.url).json()
                    self.assertTrue(after["备份目录可写"])
                    self.assertTrue(after["普通图库运行健康"])

    def test_block_sensitive_export_regression(self):
        self._auth_admin()
        fictitious_payloads = [
            {"host": "192.168.3.5"},
            {"path": r"D:\fake\photos\a.jpg"},
            {"path": "/home/fakeuser/pic.jpg"},
            {"account": "用户名：test_alice"},
            {"file": "IMG_2026_Secret.jpg"},
        ]
        for payload in fictitious_payloads:
            with patch("api.views.diagnostics.status", return_value=payload):
                self.assertEqual(
                    self.client.get(self.url + "?export=1").status_code,
                    409,
                    f"Expected 409 for {payload}",
                )
