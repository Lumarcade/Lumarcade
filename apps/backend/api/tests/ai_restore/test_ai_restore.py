from __future__ import annotations

import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from api.ai_restore import config, processor
from api.ai_restore.job import run_ai_restore_job
from api.models import LongRunningJob
from api.tests.utils import create_test_file, create_test_photo, create_test_user


class AIRestoreUnitTests(TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp_dir.cleanup)

    def test_config_persistence_and_validation(self) -> None:
        with override_settings(BASE_DATA=self.tmp_dir.name):
            cfg = config.get_admin_config()
            self.assertFalse(cfg["enabled"])
            self.assertEqual(cfg["default_resolution"], 512)

            updated = config.update_config(
                {
                    "enabled": True,
                    "comfyui_url": "http://127.0.0.1:8188/",
                    "default_resolution": 768,
                    "default_frames": 121,
                }
            )
            self.assertTrue(updated["enabled"])
            self.assertEqual(updated["comfyui_url"], "http://127.0.0.1:8188")
            self.assertEqual(updated["default_resolution"], 768)

            with self.assertRaises(ValueError):
                config.update_config({"comfyui_url": "ftp://invalid"})
            with self.assertRaises(ValueError):
                config.update_config({"workflow_json": "{not valid json"})

    def test_render_workflow_preserves_types_and_substitutes_strings(self) -> None:
        tpl = {
            "node1": {
                "inputs": {
                    "frames": "{{FRAMES}}",
                    "prompt": "prefix {{PROMPT}} suffix",
                    "width": "{{WIDTH}}",
                }
            }
        }
        rendered = processor.render_workflow(
            tpl,
            {"FRAMES": 121, "PROMPT": "clean detail", "WIDTH": 768},
        )
        self.assertEqual(rendered["node1"]["inputs"]["frames"], 121)
        self.assertIsInstance(rendered["node1"]["inputs"]["frames"], int)
        self.assertEqual(
            rendered["node1"]["inputs"]["prompt"], "prefix clean detail suffix"
        )
        self.assertEqual(rendered["node1"]["inputs"]["width"], 768)

    def test_generate_mask_png_white_inside_black_outside(self) -> None:
        dest = Path(self.tmp_dir.name) / "mask.png"
        out_path, box = processor.generate_mask_png(
            100,
            100,
            {"left": 0.2, "top": 0.3, "right": 0.6, "bottom": 0.7},
            dest,
            feather=0,
        )
        self.assertTrue(out_path.exists())
        self.assertEqual(box, {"x": 20, "y": 30, "w": 40, "h": 40})
        with Image.open(out_path) as img:
            self.assertEqual(img.size, (100, 100))
            self.assertEqual(img.getpixel((0, 0)), 0)
            self.assertEqual(img.getpixel((40, 50)), 255)


class AIRestoreAPITests(TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp_dir.cleanup)
        self.admin = create_test_user(
            is_admin=True,
            username="admin_ai", email="admin@example.com", password="secret"
        )
        self.user = create_test_user(
            username="user_ai", email="user@example.com", password="secret"
        )
        self.client = APIClient()

        self.src_path = Path(self.tmp_dir.name) / "sample.png"
        Image.new("RGB", (128, 128), (40, 80, 120)).save(self.src_path)
        self.file_obj = create_test_file(
            str(self.src_path), self.user, hash_value="a" * 32,
        )
        self.photo = create_test_photo(
            owner=self.user,
            main_file=self.file_obj,
            added_on=timezone.now(),
        )

    def test_status_is_limited_to_the_owners_restore_jobs(self):
        job = LongRunningJob.create_job(user=self.user, job_type=LongRunningJob.JOB_AI_RESTORE)
        url = f"/api/ai-restore/jobs/{job.job_id}/"
        self.client.force_authenticate(user=self.admin)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.client.force_authenticate(user=self.user)
        self.assertEqual(self.client.get(url).json()["job_id"], job.job_id)
        job.job_type = LongRunningJob.JOB_SCAN_PHOTOS
        job.save(update_fields=["job_type"])
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_config_permissions(self) -> None:
        with override_settings(BASE_DATA=self.tmp_dir.name):
            self.client.force_authenticate(user=self.user)
            resp = self.client.get("/api/ai-restore/config/")
            self.assertEqual(resp.status_code, 200)
            self.assertNotIn("comfyui_url", resp.data)

            forbidden = self.client.post(
                "/api/ai-restore/config/", {"enabled": True}, format="json"
            )
            self.assertEqual(forbidden.status_code, 403)

            self.client.force_authenticate(user=self.admin)
            ok = self.client.post(
                "/api/ai-restore/config/",
                {"enabled": True, "comfyui_url": "http://127.0.0.1:8188"},
                format="json",
            )
            self.assertEqual(ok.status_code, 200)
            self.assertTrue(ok.data["enabled"])
            self.assertIn("default_workflow_template", ok.data)

    def test_run_ai_restore_job_non_destructive(self) -> None:
        with override_settings(BASE_DATA=self.tmp_dir.name):
            config.update_config(
                {"enabled": True, "comfyui_url": "http://127.0.0.1:8188"}
            )
            restored_photo = create_test_photo(
                owner=self.user,
                added_on=timezone.now(),
            )
            job = LongRunningJob.create_job(
                user=self.user,
                job_type=LongRunningJob.JOB_AI_RESTORE,
            )

            def fake_download(_url, _info, dest_path: Path) -> Path:
                Image.new("RGB", (512, 512), (200, 210, 220)).save(dest_path)
                return dest_path

            with (
                patch("api.ai_restore.comfyui_client.check_workflow") as preflight,
                patch(
                    "api.ai_restore.comfyui_client.upload_file",
                    side_effect=["lumarcade_restore/in.png", "lumarcade_restore/mask.png"],
                ),
                patch(
                    "api.ai_restore.comfyui_client.queue_prompt",
                    return_value="prompt-123",
                ),
                patch(
                    "api.ai_restore.comfyui_client.poll_until_done",
                    return_value={"filename": "out.png", "subfolder": "", "type": "output"},
                ),
                patch(
                    "api.ai_restore.comfyui_client.download_output",
                    side_effect=fake_download,
                ),
                patch(
                    "api.ai_restore.job.create_new_image",
                    return_value=restored_photo,
                ),
                patch("api.ai_restore.job.process_uploaded_photo"),
            ):
                run_ai_restore_job(
                    self.user.id,
                    self.photo.image_hash,
                    {
                        "region": {"left": 0.1, "top": 0.1, "right": 0.9, "bottom": 0.9},
                        "resolution": 512,
                        "frames": 1,
                    },
                    job.job_id,
                )

            preflight.assert_called_once()
            job.refresh_from_db()
            self.assertTrue(job.finished)
            self.assertFalse(job.failed)
            self.assertEqual(job.result["restored_image_hash"], restored_photo.image_hash)
            self.assertTrue(self.src_path.exists())
            out_path = Path(job.result["output_path"])
            self.assertTrue(out_path.exists())
            self.assertNotEqual(out_path, self.src_path)
