from __future__ import annotations

import hashlib
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from constance.test import override_config
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from api.accounts.directories import normalize_library_folder, normalize_scan_directory
from api.tests.utils import create_test_user
from api.photos.media_files import calculate_hash
from api.views.upload import UploadPhotosChunkedComplete


class MultiDriveAndUploadTargetTests(TestCase):
    def setUp(self) -> None:
        self.root_c = tempfile.TemporaryDirectory()
        self.root_d = tempfile.TemporaryDirectory()
        self.addCleanup(self.root_c.cleanup)
        self.addCleanup(self.root_d.cleanup)

        self.user_dir = Path(self.root_d.name) / "UserMain"
        self.user_dir.mkdir(parents=True, exist_ok=True)

        self.admin = create_test_user(
            is_admin=True,
            username="admin_drive", email="admin_d@example.com", password="secret"
        )
        self.user = create_test_user(
            username="user_drive",
            email="user_d@example.com",
            password="secret",
            scan_directory=str(self.user_dir),
        )

    def test_scan_directory_and_library_folder_accept_picker_roots(self) -> None:
        sub_d = Path(self.root_d.name) / "Family"
        sub_d.mkdir(parents=True, exist_ok=True)
        other_user = create_test_user(
            username="user_other", email="other_d@example.com", password="secret"
        )
        with override_settings(
            DATA_ROOT=self.root_c.name,
            DIRECTORY_PICKER_ROOTS=[self.root_c.name, self.root_d.name],
        ):
            normalized = normalize_scan_directory(str(sub_d), other_user)
            self.assertEqual(
                os.path.normcase(normalized or ""),
                os.path.normcase(str(sub_d)),
            )
            other_user.scan_directory = normalized
            other_user.save()

            lib_sub = Path(self.root_c.name) / "Extra"
            lib_sub.mkdir(parents=True, exist_ok=True)
            normalized_lib = normalize_library_folder(str(lib_sub), other_user)
            self.assertEqual(
                os.path.normcase(normalized_lib),
                os.path.normcase(str(lib_sub)),
            )

    def test_dirtree_lists_all_picker_roots_and_allows_subfolder_creation(self) -> None:
        client = APIClient()
        client.force_authenticate(user=self.admin)
        with override_settings(
            DATA_ROOT=self.root_c.name,
            DIRECTORY_PICKER_ROOTS=[self.root_c.name, self.root_d.name],
        ):
            resp = client.get("/api/dirtree/")
            self.assertEqual(resp.status_code, 200)
            returned_paths = {
                os.path.normcase(item["absolute_path"]) for item in resp.data
            }
            self.assertIn(os.path.normcase(self.root_c.name), returned_paths)
            self.assertIn(os.path.normcase(self.root_d.name), returned_paths)

            mk = client.post(
                "/api/dirtree/folders/",
                {"parent_path": self.root_d.name, "name": "NewDriveFolder"},
                format="json",
            )
            self.assertEqual(mk.status_code, 201)
            self.assertTrue((Path(self.root_d.name) / "NewDriveFolder").is_dir())

    @override_config(ALLOW_UPLOAD=True)
    def test_chunked_upload_complete_uses_target_folder_and_rejects_outside(self) -> None:
        target_dir = self.user_dir / "Trips"
        target_dir.mkdir(parents=True, exist_ok=True)
        outside_dir = Path(self.root_c.name) / "Outside"
        outside_dir.mkdir(parents=True, exist_ok=True)

        img_path = Path(self.root_c.name) / "upload_src.png"
        Image.new("RGB", (32, 32), (10, 120, 200)).save(img_path)
        raw_bytes = img_path.read_bytes()

        client = APIClient()
        token = str(AccessToken.for_user(self.user))
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

        # 1. Start chunked upload
        up = client.post(
            "/api/upload/",
            {
                "file": SimpleUploadedFile("trip.png", raw_bytes, content_type="image/png"),
                "md5": "",
                "offset": "0",
                "user": str(self.user.id),
            },
        )
        self.assertEqual(up.status_code, 200)
        upload_id = up.json()["upload_id"]
        md5 = hashlib.md5(raw_bytes).hexdigest()

        # 2. Reject outside target_folder
        bad = client.post(
            "/api/upload/complete/",
            {
                "upload_id": upload_id,
                "md5": md5,
                "user": str(self.user.id),
                "filename": "trip.png",
                "target_folder": str(outside_dir),
            },
        )
        self.assertEqual(bad.status_code, 400)

        # 3. Re-upload and complete into target_folder + subfolder
        up2 = client.post(
            "/api/upload/",
            {
                "file": SimpleUploadedFile("trip.png", raw_bytes, content_type="image/png"),
                "md5": "",
                "offset": "0",
                "user": str(self.user.id),
            },
        )
        self.assertEqual(up2.status_code, 200)
        upload_id2 = up2.json()["upload_id"]

        with patch.object(UploadPhotosChunkedComplete, "import_photo") as mock_import:
            ok = client.post(
                "/api/upload/complete/",
                {
                    "upload_id": upload_id2,
                    "md5": md5,
                    "user": str(self.user.id),
                    "filename": "trip.png",
                    "target_folder": str(target_dir),
                    "folder": "2026",
                },
            )
        self.assertEqual(ok.status_code, 200)
        mock_import.assert_called_once()
        saved_path = Path(mock_import.call_args.args[1])
        self.assertEqual(saved_path, target_dir / "2026" / "trip.png")
        self.assertTrue(saved_path.exists())
