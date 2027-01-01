"""Targeted tests for 1.9.0.22: private isolation, idle engine, video multi-frame, AIGC & NSFW."""

from __future__ import annotations

import math
import tempfile
from pathlib import Path
from unittest import mock

from django.conf import settings
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image, PngImagePlugin
from rest_framework.test import APIClient

from api.directory_watcher import processing_jobs
from api.jobs import idle_scheduler
from api.jobs.pool import Pool, PoolSettings
from api.models import File, MediaReviewSignal, Photo, User
from api.models.media_review import AigcStatus, NsfwStatus
from api.optional_components.registry import COMPONENTS
from api.review import aigc_metadata, scanner, visual_detectors
from api.search import embedding_jobs, similarity, video_frame_tags
from api.video import frame_pipeline


def _make_photo(
    user: User,
    image_hash: str,
    *,
    video: bool = False,
    out_of_library: bool = False,
    in_trashcan: bool = False,
    removed: bool = False,
    clip_model: str | None = None,
    clip_emb: list[float] | None = None,
    video_transfer: str | None = None,
    file_path: str | None = None,
) -> Photo:
    main = None
    if file_path:
        main = File.objects.create(hash=f"f-{image_hash}", path=file_path, type=File.VIDEO if video else File.IMAGE)
    photo = Photo.objects.create(
        image_hash=image_hash,
        owner=user,
        video=video,
        added_on=timezone.now(),
        out_of_library=out_of_library,
        in_trashcan=in_trashcan,
        removed=removed,
        clip_embeddings_model=clip_model,
        clip_embeddings=clip_emb,
        video_color_transfer=video_transfer,
        main_file=main,
    )
    return photo


class PrivateIsolationTests(TestCase):
    def setUp(self) -> None:
        self.user = User.objects.create_user(username="iso-user", password="pw")
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        f_lib = str(Path(self.tmp.name) / "lib.mp4")
        f_vault = str(Path(self.tmp.name) / "vault.mp4")
        Path(f_lib).write_bytes(b"mp4")
        Path(f_vault).write_bytes(b"mp4")

        self.lib = _make_photo(
            self.user, "lib-1", clip_model="openclip_vitb32", clip_emb=[0.1, 0.2]
        )
        self.vaulted = _make_photo(
            self.user,
            "vault-1",
            out_of_library=True,
            clip_model="openclip_vitb32",
            clip_emb=[0.1, 0.2],
        )
        self.trashed = _make_photo(self.user, "trash-1", in_trashcan=True)
        self.removed = _make_photo(self.user, "rem-1", removed=True)
        self.lib_vid = _make_photo(self.user, "vid-lib", video=True, file_path=f_lib)
        self.vault_vid = _make_photo(
            self.user, "vid-vault", video=True, out_of_library=True, file_path=f_vault
        )

    def test_all_background_ai_queries_exclude_vault_trash_removed(self) -> None:
        tag_ids = set(processing_jobs.photos_to_tag(self.user, full_scan=False).values_list("image_hash", flat=True))
        self.assertNotIn("vault-1", tag_ids)
        self.assertNotIn("trash-1", tag_ids)
        self.assertNotIn("rem-1", tag_ids)

        cap_ids = set(processing_jobs.photos_to_caption(self.user, full_scan=True).values_list("image_hash", flat=True))
        self.assertNotIn("vault-1", cap_ids)
        self.assertNotIn("trash-1", cap_ids)
        self.assertNotIn("rem-1", cap_ids)

        ocr_ids = set(processing_jobs.photos_needing_ocr(self.user, "paddleocr").values_list("image_hash", flat=True))
        self.assertNotIn("vault-1", ocr_ids)

        face_ids = set(processing_jobs._faces_to_scan(self.user, full_scan=True).values_list("image_hash", flat=True))
        self.assertNotIn("vault-1", face_ids)

        probe_ids = set(processing_jobs.videos_to_probe(self.user).values_list("image_hash", flat=True))
        self.assertEqual(probe_ids, {"vid-lib"})

        emb_ids = set(embedding_jobs.photos_missing_clip_embeddings(self.user).values_list("image_hash", flat=True))
        self.assertNotIn("vault-1", emb_ids)
        self.assertNotIn("trash-1", emb_ids)
        self.assertNotIn("rem-1", emb_ids)

        sim_ids = set(similarity._indexed_photos(self.user).values_list("image_hash", flat=True))
        self.assertEqual(sim_ids, {"lib-1"})


class IdleEngineWiringTests(TestCase):
    def test_middleware_registered_in_production(self) -> None:
        self.assertIn(
            "api.jobs.idle_scheduler.IdleActivityMiddleware", settings.MIDDLEWARE
        )

    def test_pool_registers_idle_scheduler_periodic_hook(self) -> None:
        pool = Pool(PoolSettings(workers=1))
        self.addCleanup(pool.request_stop)
        actions = [item.action for item in pool.periodic]
        self.assertIn(pool._tick_idle_scheduler, actions)
        with mock.patch.object(idle_scheduler, "tick_idle_scheduler") as tick:
            pool._tick_idle_scheduler()
            tick.assert_called_once()


class VideoMultiFrameTests(TestCase):
    def test_sample_timestamps_scales_with_duration(self) -> None:
        self.assertEqual(len(frame_pipeline.sample_timestamps(10.0)), 3)
        self.assertEqual(len(frame_pipeline.sample_timestamps(45.0)), 4)
        self.assertEqual(len(frame_pipeline.sample_timestamps(180.0)), 5)
        self.assertEqual(frame_pipeline.sample_timestamps(0.0), [])

    def test_mean_l2_pooling_is_unit_length(self) -> None:
        with mock.patch(
            "api.search.video_frame_tags.create_clip_embeddings",
            side_effect=[
                ([[3.0, 0.0]], [3.0], [["beach", "sunset"]]),
                ([[0.0, 4.0]], [4.0], [["beach", "sky"]]),
                ([[3.0, 4.0]], [5.0], [["beach"]]),
            ],
        ):
            tags, emb, mag = video_frame_tags.tags_and_embedding_from_paths(
                ["f1.jpg", "f2.jpg", "f3.jpg"]
            )
        self.assertEqual(tags, ["beach"])
        self.assertIsNotNone(emb)
        assert emb is not None
        norm = math.sqrt(sum(x * x for x in emb))
        self.assertAlmostEqual(norm, 1.0, places=5)
        self.assertEqual(mag, 1.0)


class AigcAndNsfwTests(TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        override = override_settings(BASE_DATA=self.tmp.name)
        override.enable()
        self.addCleanup(override.disable)
        self.user = User.objects.create_user(username="rev-user", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _create_comfy_png(self, name: str) -> str:
        path = str(Path(self.tmp.name) / name)
        img = Image.new("RGB", (16, 16), (120, 80, 40))
        meta = PngImagePlugin.PngInfo()
        meta.add_text("workflow", '{"nodes": []}')
        img.save(path, pnginfo=meta)
        return path

    def test_optional_components_registered(self) -> None:
        self.assertIn("aigc_detector", COMPONENTS)
        self.assertIn("nsfw_detector", COMPONENTS)
        nsfw_spec = COMPONENTS["nsfw_detector"]
        self.assertIn("onnx-community/nsfw_image_detection-ONNX", nsfw_spec.source_url)
        self.assertTrue(nsfw_spec.source_url.endswith("/onnx/model_quantized.onnx"))

    def test_nsfw_vit_preprocessing_normalization(self) -> None:
        gray_path = str(Path(self.tmp.name) / "gray.png")
        white_path = str(Path(self.tmp.name) / "white.png")
        Image.new("RGB", (32, 32), (128, 128, 128)).save(gray_path)
        Image.new("RGB", (32, 32), (255, 255, 255)).save(white_path)

        gray_t = visual_detectors._preprocess_image(
            gray_path, mean=visual_detectors.VIT_MEAN, std=visual_detectors.VIT_STD
        )
        white_t = visual_detectors._preprocess_image(
            white_path, mean=visual_detectors.VIT_MEAN, std=visual_detectors.VIT_STD
        )
        self.assertEqual(gray_t.shape, (1, 3, 224, 224))
        self.assertAlmostEqual(float(gray_t.mean()), (128.0 / 255.0 - 0.5) / 0.5, places=4)
        self.assertAlmostEqual(float(white_t.mean()), 1.0, places=4)

    def test_aigc_metadata_detects_comfyui_and_mp4_c2pa(self) -> None:
        png = self._create_comfy_png("comfy.png")
        score, source = aigc_metadata.detect_aigc_metadata(png)
        self.assertEqual(score, 1.0)
        self.assertEqual(source, "metadata:ComfyUI")

        mp4 = str(Path(self.tmp.name) / "sora.mp4")
        Path(mp4).write_bytes(b"\x00\x00\x00\x20ftypisom\x00\x00moov\x00jumb\x00c2pa\x00")
        m_score, m_src = aigc_metadata.detect_aigc_metadata(mp4)
        self.assertEqual(m_score, 1.0)
        self.assertEqual(m_src, "metadata:C2PA")

    def test_visual_models_missing_gracefully_degrade(self) -> None:
        self.assertFalse(visual_detectors.is_model_installed("aigc_detector"))
        self.assertFalse(visual_detectors.is_model_installed("nsfw_detector"))
        png = self._create_comfy_png("degrade.png")
        p = _make_photo(self.user, "deg-1", file_path=png)
        sig = scanner.scan_photo_review(p, self.user)
        assert sig is not None
        self.assertEqual(sig.aigc_score, 1.0)
        self.assertEqual(sig.aigc_source, "metadata:ComfyUI")
        self.assertIsNone(sig.nsfw_score)

    def test_nsfw_auto_vault_only_when_enabled_and_gte_90(self) -> None:
        png = self._create_comfy_png("nsfw.png")
        p_off = _make_photo(self.user, "nsfw-off", file_path=png)
        with (
            mock.patch.object(visual_detectors, "is_model_installed", return_value=True),
            mock.patch.object(visual_detectors, "score_aigc_image", return_value=0.1),
            mock.patch.object(visual_detectors, "score_nsfw_image", return_value=0.95),
        ):
            sig = scanner.scan_photo_review(p_off, self.user)
        assert sig is not None
        p_off.refresh_from_db()
        self.assertFalse(p_off.out_of_library)
        self.assertEqual(sig.nsfw_status, NsfwStatus.PENDING)

        self.user.nsfw_auto_vault_enabled = True
        self.user.save(update_fields=["nsfw_auto_vault_enabled"])
        png2 = self._create_comfy_png("nsfw2.png")
        p_on = _make_photo(self.user, "nsfw-on", file_path=png2)
        with (
            mock.patch.object(visual_detectors, "is_model_installed", return_value=True),
            mock.patch.object(visual_detectors, "score_aigc_image", return_value=0.1),
            mock.patch.object(visual_detectors, "score_nsfw_image", return_value=0.92),
        ):
            sig2 = scanner.scan_photo_review(p_on, self.user)
        assert sig2 is not None
        p_on.refresh_from_db()
        self.assertTrue(p_on.out_of_library)
        self.assertEqual(sig2.nsfw_status, NsfwStatus.MOVED_TO_VAULT)

    def test_review_endpoints_and_settings(self) -> None:
        p1 = _make_photo(self.user, "rev-a1")
        p2 = _make_photo(self.user, "rev-a2")
        MediaReviewSignal.objects.create(
            photo=p1, aigc_score=0.95, aigc_source="metadata:ComfyUI", aigc_status=AigcStatus.PENDING,
            nsfw_score=0.65, nsfw_status=NsfwStatus.PENDING,
        )
        MediaReviewSignal.objects.create(
            photo=p2, aigc_score=0.20, aigc_source="visual", aigc_status=AigcStatus.PENDING,
            nsfw_score=0.15, nsfw_status=NsfwStatus.PENDING,
        )

        res = self.client.get("/api/windows/review/aigc/?min_score=0.30&status=pending")
        self.assertEqual(res.status_code, 200)
        self.assertEqual([i["image_hash"] for i in res.json()["items"]], ["rev-a1"])

        act = self.client.post(
            "/api/windows/review/aigc/action/",
            {"image_hashes": ["rev-a1"], "action": "ignore"},
            format="json",
        )
        self.assertEqual(act.status_code, 200)
        res_ignored = self.client.get("/api/windows/review/aigc/?min_score=0.30&status=ignored")
        self.assertEqual([i["image_hash"] for i in res_ignored.json()["items"]], ["rev-a1"])

        nsfw_res = self.client.get("/api/windows/review/nsfw/?min_score=0.30&status=pending")
        self.assertEqual(nsfw_res.status_code, 200)
        self.assertEqual([i["image_hash"] for i in nsfw_res.json()["items"]], ["rev-a1"])

        patch_res = self.client.patch(
            "/api/windows/review/settings/",
            {"nsfw_auto_vault_enabled": True, "auto_detect_enabled": False},
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertTrue(patch_res.json()["nsfw_auto_vault_enabled"])
        self.assertFalse(patch_res.json()["auto_detect_enabled"])
