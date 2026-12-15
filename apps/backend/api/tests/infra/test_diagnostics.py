from unittest.mock import patch

from rest_framework.test import APITestCase

from api.tests.utils import create_test_user


class TestDiagnostics(APITestCase):
    url = "/api/diagnostics/"

    def test_denied(self):
        for user in [None, create_test_user()]:
            self.client.force_authenticate(user=user)
            for suffix in ["", "?export=1"]:
                self.assertIn(self.client.get(self.url + suffix).status_code, [401, 403])

    @patch("api.views.diagnostics.listening", return_value=False)
    def test_admin(self, _listener):
        user = create_test_user()
        user.is_staff = True
        self.client.force_authenticate(user=user)
        data = self.client.get(self.url).json()
        self.assertTrue(data["数据库迁移完成"])
        self.assertTrue(all(isinstance(value, bool) for value in data.values()))
        result = self.client.get(self.url + "?export=1")
        self.assertEqual(data, result.json())
        self.assertIn("attachment", result["Content-Disposition"])
        self.assertIn("no-store", result["Cache-Control"])

    def test_block_sensitive_export(self):
        user = create_test_user()
        user.is_staff = True
        self.client.force_authenticate(user=user)
        with patch("api.views.diagnostics.status", return_value={"host": "192.168.3.5"}):
            self.assertEqual(self.client.get(self.url + "?export=1").status_code, 409)
