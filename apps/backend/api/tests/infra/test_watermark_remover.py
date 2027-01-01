import os
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

import numpy as np
from django.test import override_settings
from django.utils import timezone
from PIL import Image, ImageDraw
from rest_framework import status
from rest_framework.test import APITestCase

from api.models import File, Photo
from api.optional_components import manager as oc_manager
from api.optional_components.registry import COMPONENTS
from api.photos import watermark
from api.tests.utils import create_test_user


def _make_watermarked_png(path: Path) -> bytes:
    img = Image.new("RGB", (400, 300), (180, 200, 220))
    draw = ImageDraw.Draw(img)
    # High-contrast corner watermark block in bottom-right
    draw.rectangle([305, 260, 390, 290], fill=(255, 255, 255), outline=(20, 20, 20), width=2)
    draw.line([312, 268, 382, 268], fill=(10, 10, 10), width=2)
    draw.line([312, 275, 382, 275], fill=(10, 10, 10), width=2)
    draw.line([312, 282, 382, 282], fill=(10, 10, 10), width=2)
    img.save(path, format="PNG")
    return path.read_bytes()


class WatermarkRemoverTests(APITestCase):
    def setUp(self):
        self.user = create_test_user(is_admin=False)
        self.other = create_test_user(is_admin=False)
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.img_path = self.root / "sample.png"
        self.orig_bytes = _make_watermarked_png(self.img_path)
        self.orig_mtime = self.img_path.stat().st_mtime

        self.main_file = File.objects.create(hash="wm-file-1", path=str(self.img_path), type=File.IMAGE)
        vid_file = File.objects.create(hash="wm-file-2", path=str(self.root / "sample.mp4"), type=File.VIDEO)
        ool_file = File.objects.create(hash="wm-file-3", path=str(self.root / "ool.png"), type=File.IMAGE)
        trash_file = File.objects.create(hash="wm-file-4", path=str(self.root / "trash.png"), type=File.IMAGE)
        other_file = File.objects.create(hash="wm-file-5", path=str(self.root / "other.png"), type=File.IMAGE)
        now = timezone.now()
        self.photo = Photo.objects.create(
            image_hash="wm-photo-1",
            owner=self.user,
            main_file=self.main_file,
            added_on=now,
            video=False,
            out_of_library=False,
            in_trashcan=False,
        )
        self.video = Photo.objects.create(
            image_hash="wm-video-1",
            owner=self.user,
            main_file=vid_file,
            added_on=now,
            video=True,
            out_of_library=False,
            in_trashcan=False,
        )
        self.ool = Photo.objects.create(
            image_hash="wm-ool-1",
            owner=self.user,
            main_file=ool_file,
            added_on=now,
            video=False,
            out_of_library=True,
            in_trashcan=False,
        )
        self.trashed = Photo.objects.create(
            image_hash="wm-trash-1",
            owner=self.user,
            main_file=trash_file,
            added_on=now,
            video=False,
            out_of_library=False,
            in_trashcan=True,
        )
        self.other_photo = Photo.objects.create(
            image_hash="wm-other-1",
            owner=self.other,
            main_file=other_file,
            added_on=now,
            video=False,
            out_of_library=False,
            in_trashcan=False,
        )
        watermark.unload_all_sessions()

    def tearDown(self):
        watermark.unload_all_sessions()
        self.tmp.cleanup()

    def test_component_registered_and_env_overrides(self):
        self.assertIn("watermark_remover", COMPONENTS)
        spec = COMPONENTS["watermark_remover"]
        self.assertEqual(spec.kind, "binary")
        self.assertTrue(spec.binary_relpath.endswith(".onnx"))

        with patch.dict(
            os.environ,
            {
                "LUMARCADE_COMPONENT_URL_WATERMARK_REMOVER": "https://mirror.example/lama.onnx",
                "LUMARCADE_COMPONENT_SHA256_WATERMARK_REMOVER": "ABCDEF" + "0" * 58,
            },
        ):
            self.assertEqual(oc_manager._resolve_download_url(spec, None), "https://mirror.example/lama.onnx")
            self.assertEqual(oc_manager._resolve_expected_sha256(spec, None), ("abcdef" + "0" * 58))

    def test_idle_session_unload(self):
        watermark._session = object()
        watermark._last_used = 100.0
        self.assertEqual(watermark.unload_idle_sessions(now_mono=150.0), 0)
        self.assertIsNotNone(watermark._session)
        self.assertEqual(watermark.unload_idle_sessions(now_mono=250.0), 1)
        self.assertIsNone(watermark._session)

    def test_auth_private_door_and_media_isolation(self):
        detect_url = f"/api/windows/photos/{self.photo.image_hash}/watermark/detect/"
        remove_url = f"/api/windows/photos/{self.photo.image_hash}/watermark/remove/"

        # Unauthenticated -> 401
        self.assertEqual(self.client.post(detect_url).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.post(remove_url).status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.user)

        # 8001 private door open -> 403
        with patch("api.views.windows_watermark.private_door_open", return_value=True):
            self.assertEqual(self.client.post(detect_url).status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(self.client.post(remove_url).status_code, status.HTTP_403_FORBIDDEN)

        # Video rejected -> 400
        res_vid = self.client.post(f"/api/windows/photos/{self.video.image_hash}/watermark/detect/")
        self.assertEqual(res_vid.status_code, status.HTTP_400_BAD_REQUEST)

        # Out-of-library, trashed, and other user -> 404
        for target in (self.ool, self.trashed, self.other_photo):
            self.assertEqual(
                self.client.post(f"/api/windows/photos/{target.image_hash}/watermark/detect/").status_code,
                status.HTTP_404_NOT_FOUND,
            )
            self.assertEqual(
                self.client.post(
                    f"/api/windows/photos/{target.image_hash}/watermark/remove/",
                    {"regions": [{"x": 0.7, "y": 0.8, "w": 0.2, "h": 0.1}]},
                    format="json",
                ).status_code,
                status.HTTP_404_NOT_FOUND,
            )

    def test_detect_preview_degrades_and_save_creates_copy_only(self):
        self.client.force_authenticate(user=self.user)
        with override_settings(BASE_DATA=str(self.root / "data")):
            detect_res = self.client.post(f"/api/windows/photos/{self.photo.image_hash}/watermark/detect/")
            self.assertEqual(detect_res.status_code, status.HTTP_200_OK)
            self.assertEqual(detect_res.data["image_width"], 400)
            self.assertEqual(detect_res.data["image_height"], 300)
            self.assertFalse(detect_res.data["lama_installed"])
            self.assertIsInstance(detect_res.data["regions"], list)
            for reg in detect_res.data["regions"]:
                self.assertGreaterEqual(reg["x"], 0.0)
                self.assertLessEqual(reg["x"] + reg["w"], 1.0001)
                self.assertGreaterEqual(reg["y"], 0.0)
                self.assertLessEqual(reg["y"] + reg["h"], 1.0001)

            # Empty mask -> 400
            empty_res = self.client.post(
                f"/api/windows/photos/{self.photo.image_hash}/watermark/remove/",
                {"regions": [], "mask_png_base64": ""},
                format="json",
            )
            self.assertEqual(empty_res.status_code, status.HTTP_400_BAD_REQUEST)

            # Preview without installed LaMa degrades cleanly to opencv_fast
            preview_res = self.client.post(
                f"/api/windows/photos/{self.photo.image_hash}/watermark/remove/",
                {"regions": [{"x": 0.75, "y": 0.85, "w": 0.22, "h": 0.12}], "mode": "auto", "save": False},
                format="json",
            )
            self.assertEqual(preview_res.status_code, status.HTTP_200_OK)
            self.assertEqual(preview_res.data["engine_used"], "opencv_fast")
            self.assertEqual(preview_res.data["fallback_reason"], "model_not_installed")
            self.assertFalse(preview_res.data["saved"])
            self.assertTrue(preview_res.data["preview_data_url"].startswith("data:image/jpeg;base64,"))

            # Save creates sibling copy and avoids overwriting both original AND existing clean copy
            with patch("api.directory_watcher.file_handlers.create_new_image") as mock_create, patch(
                "api.directory_watcher.file_handlers.process_uploaded_photo"
            ):
                fake_new = type("FakePhoto", (), {"image_hash": "clean-hash-1"})()
                mock_create.return_value = fake_new

                save_1 = self.client.post(
                    f"/api/windows/photos/{self.photo.image_hash}/watermark/remove/",
                    {"regions": [{"x": 0.75, "y": 0.85, "w": 0.22, "h": 0.12}], "save": True},
                    format="json",
                )
                self.assertEqual(save_1.status_code, status.HTTP_200_OK)
                self.assertTrue(save_1.data["saved"])
                self.assertEqual(save_1.data["output_filename"], "sample_clean.png")
                self.assertEqual(save_1.data["new_image_hash"], "clean-hash-1")
                self.assertTrue((self.root / "sample_clean.png").is_file())

                save_2 = self.client.post(
                    f"/api/windows/photos/{self.photo.image_hash}/watermark/remove/",
                    {"regions": [{"x": 0.75, "y": 0.85, "w": 0.22, "h": 0.12}], "save": True},
                    format="json",
                )
                self.assertEqual(save_2.status_code, status.HTTP_200_OK)
                self.assertEqual(save_2.data["output_filename"], "sample_clean_2.png")
                self.assertTrue((self.root / "sample_clean_2.png").is_file())

            # Original file bytes and mtime remain completely untouched
            self.assertEqual(self.img_path.read_bytes(), self.orig_bytes)
            self.assertEqual(self.img_path.stat().st_mtime, self.orig_mtime)

    def test_build_mask_and_opencv_inpaint(self):
        mask = watermark.build_mask(400, 300, regions=[{"x": 0.75, "y": 0.85, "w": 0.2, "h": 0.1}])
        self.assertEqual(mask.shape, (300, 400))
        self.assertGreater(int(np.count_nonzero(mask)), 0)
        with override_settings(BASE_DATA=str(self.root / "data")):
            img, engine, reason = watermark.inpaint_image(str(self.img_path), mask, mode="fast")
        self.assertEqual(img.size, (400, 300))
        self.assertEqual(engine, "opencv_fast")
        self.assertIsNone(reason)
        # Ensure timestamp sanity
        self.assertGreater(time.time(), 0)
