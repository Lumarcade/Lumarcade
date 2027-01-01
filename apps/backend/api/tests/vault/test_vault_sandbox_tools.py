"""Security isolation and functional tests for 8001 private-space sandbox APIs.

Every test runs fully mocked with zero real sockets or ports, inside a temp
``BASE_DATA`` directory, with ``PRIVATE_DOOR_PORT=8001``.
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from api.models import LongRunningJob, MediaReviewSignal, Photo, PhotoOcr
from api.tests.utils import create_test_photo, create_test_user
from api.vault import sandbox_tools, storage
from api.vault.models import VaultItem, VaultSpace
from api.vault.unlock import issue_grant

PRIVATE_PORT = 8001
LIBRARY_PORT = 8000
PASSPHRASE = "correct horse battery"


def _make_jpeg_bytes(color: tuple[int, int, int] = (200, 100, 50), size: tuple[int, int] = (64, 64)) -> bytes:
    import io

    img = Image.new("RGB", size, color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class VaultSandboxToolsTest(APITestCase):
    def setUp(self) -> None:
        self.data_root = tempfile.mkdtemp(prefix="vault-sandbox-test-")
        override = override_settings(BASE_DATA=self.data_root)
        override.enable()
        self.addCleanup(shutil.rmtree, self.data_root, ignore_errors=True)
        self.addCleanup(override.disable)

        self.user = create_test_user()
        self.other = create_test_user()
        self.client.force_authenticate(user=self.user)

        resp = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.content)

        unlock_resp = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(unlock_resp.status_code, 200, unlock_resp.content)
        self.token = str(unlock_resp.json()["token"])

    def _pget(self, url: str, data=None, token: str | None = None):
        headers = {"SERVER_PORT": str(PRIVATE_PORT)}
        if token:
            headers["HTTP_X_VAULT_TOKEN"] = token
        return self.client.get(url, data, **headers)

    def _ppost(self, url: str, data=None, token: str | None = None):
        headers = {"SERVER_PORT": str(PRIVATE_PORT)}
        if token:
            headers["HTTP_X_VAULT_TOKEN"] = token
        return self.client.post(url, data or {}, format="json", **headers)

    def _create_vault_file(
        self,
        owner=None,
        name: str = "sample.jpg",
        media_type: str = VaultItem.PHOTO,
        content: bytes | None = None,
        photo: Photo | None = None,
    ) -> VaultItem:
        owner = owner or self.user
        raw = content if content is not None else _make_jpeg_bytes()
        item = VaultItem.objects.create(
            owner=owner,
            name=name,
            media_type=media_type,
            size=len(raw),
            photo=photo,
            source_path="",
        )
        storage.write_item(owner.pk, item.stored_name, [raw])
        return item

    def test_all_sandbox_endpoints_blocked_on_8000_and_locked_8001(self) -> None:
        item = self._create_vault_file()
        routes = [
            ("GET", "/api/vault/duplicates/", None),
            ("POST", "/api/vault/duplicates/resolve/", {"trash_ids": [item.pk]}),
            ("POST", f"/api/vault/items/{item.pk}/watermark-detect/", {}),
            (
                "POST",
                f"/api/vault/items/{item.pk}/watermark-remove/",
                {"regions": [{"x": 0, "y": 0, "w": 0.2, "h": 0.2}], "save": False},
            ),
            ("POST", f"/api/vault/items/{item.pk}/ai-restore/", {}),
            ("GET", "/api/vault/ai-restore/jobs/missing-job/", None),
            ("POST", "/api/vault/ai-restore/comfyui/start/", {}),
            ("GET", "/api/vault/ocr/", None),
            ("POST", "/api/vault/ocr/scan/", {"limit": 5}),
            ("GET", "/api/vault/review/", None),
            ("POST", "/api/vault/review/scan/", {"limit": 5}),
            ("POST", "/api/vault/review/action/", {"item_ids": [item.pk], "action": "ignore"}),
        ]

        # 8000 main library port: MUST return 403 even with a valid X-Vault-Token!
        for method, url, payload in routes:
            with self.subTest(port=LIBRARY_PORT, method=method, url=url):
                if method == "GET":
                    resp = self.client.get(
                        url,
                        SERVER_PORT=str(LIBRARY_PORT),
                        HTTP_X_VAULT_TOKEN=self.token,
                    )
                else:
                    resp = self.client.post(
                        url,
                        payload,
                        format="json",
                        SERVER_PORT=str(LIBRARY_PORT),
                        HTTP_X_VAULT_TOKEN=self.token,
                    )
                self.assertEqual(resp.status_code, 403, f"{url} returned {resp.status_code}")
                self.assertIn("no-store", resp.get("Cache-Control", ""))

        # 8001 locked (no token / no grant cookie): MUST return 403!
        self.client.cookies.pop("vault_grant", None)
        for method, url, payload in routes:
            with self.subTest(port=PRIVATE_PORT, locked=True, method=method, url=url):
                if method == "GET":
                    resp = self._pget(url)
                else:
                    resp = self._ppost(url, payload)
                self.assertEqual(resp.status_code, 403, f"{url} returned {resp.status_code}")
                self.assertIn("no-store", resp.get("Cache-Control", ""))

    def test_cross_user_isolation(self) -> None:
        item = self._create_vault_file(owner=self.user)
        other_space = VaultSpace.objects.create(user=self.other)
        other_space.set_passphrase(PASSPHRASE)
        other_token = issue_grant(other_space)

        self.client.force_authenticate(user=self.other)
        self.client.cookies.pop("vault_grant", None)

        # Cannot detect watermark or remove watermark on someone else's item
        r1 = self._ppost(f"/api/vault/items/{item.pk}/watermark-detect/", {}, token=other_token)
        self.assertEqual(r1.status_code, 404)
        self.assertIn("no-store", r1.get("Cache-Control", ""))

        r2 = self._ppost(f"/api/vault/items/{item.pk}/ai-restore/", {}, token=other_token)
        self.assertEqual(r2.status_code, 404)

        # Cannot resolve another user's item into trash
        r3 = self._ppost("/api/vault/duplicates/resolve/", {"trash_ids": [item.pk]}, token=other_token)
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["trashed"], 0)
        item.refresh_from_db()
        self.assertIsNone(item.trashed_at)

    def test_filter_and_sort_vault_items(self) -> None:
        small_photo = self._create_vault_file(name="small.jpg", content=b"a" * 100)
        big_photo = self._create_vault_file(name="big.jpg", content=b"b" * 500)
        short_vid_photo = create_test_photo(
            owner=self.user, video=True, video_length="00:00:05", out_of_library=True, hidden=True
        )
        long_vid_photo = create_test_photo(
            owner=self.user, video=True, video_length="00:01:30", out_of_library=True, hidden=True
        )
        short_vid = self._create_vault_file(
            name="short.mp4", media_type=VaultItem.VIDEO, content=b"v" * 200, photo=short_vid_photo
        )
        long_vid = self._create_vault_file(
            name="long.mp4", media_type=VaultItem.VIDEO, content=b"v" * 300, photo=long_vid_photo
        )

        # Filter video only
        vresp = self._pget("/api/vault/items/", {"media_type": "video", "sort": "duration", "order": "desc"}, token=self.token)
        self.assertEqual(vresp.status_code, 200)
        vids = vresp.json()["results"]
        self.assertEqual([v["id"] for v in vids], [long_vid.pk, short_vid.pk])
        self.assertAlmostEqual(vids[0]["duration_seconds"], 90.0)
        self.assertAlmostEqual(vids[1]["duration_seconds"], 5.0)

        # Sort by size asc
        sresp = self._pget("/api/vault/items/", {"media_type": "photo", "sort": "size", "order": "asc"}, token=self.token)
        self.assertEqual(sresp.status_code, 200)
        self.assertEqual([p["id"] for p in sresp.json()["results"]], [small_photo.pk, big_photo.pk])

    def test_duplicates_scoped_to_vault_and_resolve_to_vault_trash_only(self) -> None:
        raw_exact = _make_jpeg_bytes((12, 34, 56))
        v1 = self._create_vault_file(name="dup1.jpg", content=raw_exact)
        v2 = self._create_vault_file(name="dup2.jpg", content=raw_exact)

        # Main library photo with same bytes MUST NOT appear in vault duplicates
        lib_photo = create_test_photo(owner=self.user, out_of_library=False, hidden=False)

        with patch.object(sandbox_tools, "calculate_perceptual_hash", return_value=None):
            resp = self._pget("/api/vault/duplicates/", token=self.token)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIn("no-store", resp.get("Cache-Control", ""))
        data = resp.json()
        self.assertEqual(data["total_groups"], 1)
        group = data["groups"][0]
        self.assertEqual(group["match_type"], "exact")
        self.assertEqual({i["id"] for i in group["items"]}, {v1.pk, v2.pk})

        # Resolve: keep v1, trash v2 -> ONLY v2.trashed_at set; lib_photo untouched
        keep_id = group["recommended_keep_id"]
        trash_id = v2.pk if keep_id == v1.pk else v1.pk
        rresp = self._ppost(
            "/api/vault/duplicates/resolve/",
            {"trash_ids": [v1.pk, v2.pk], "keep_id": keep_id},
            token=self.token,
        )
        self.assertEqual(rresp.status_code, 200)
        self.assertEqual(rresp.json()["trashed"], 1)

        VaultItem.objects.get(pk=keep_id)
        self.assertIsNone(VaultItem.objects.get(pk=keep_id).trashed_at)
        self.assertIsNotNone(VaultItem.objects.get(pk=trash_id).trashed_at)
        lib_photo.refresh_from_db()
        self.assertFalse(lib_photo.in_trashcan)

    def test_duplicates_visual_phash_clustering(self) -> None:
        a = self._create_vault_file(name="vis_a.jpg", content=b"a" * 111)
        b = self._create_vault_file(name="vis_b.jpg", content=b"b" * 222)
        c = self._create_vault_file(name="vis_c.jpg", content=b"c" * 333)

        def fake_phash(path: str) -> str:
            if str(a.stored_name) in path:
                return "0000000000000000"
            if str(b.stored_name) in path:
                return "000000000000000f"  # distance 4 <= 10
            return "ffffffffffffffff"  # distance 64

        with patch.object(sandbox_tools, "calculate_perceptual_hash", side_effect=fake_phash):
            resp = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
        self.assertEqual(resp.status_code, 200)
        groups = resp.json()["groups"]
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["match_type"], "visual")
        self.assertEqual({i["id"] for i in groups[0]["items"]}, {a.pk, b.pk})
        self.assertNotIn(c.pk, {i["id"] for i in groups[0]["items"]})

    def test_watermark_remove_saves_only_inside_vault(self) -> None:
        item = self._create_vault_file(name="wm.jpg")
        cleaned = Image.new("RGB", (64, 64), color=(10, 20, 30))

        with (
            patch("api.views.vault.watermark.detect_watermark_regions", return_value={"regions": [], "image_width": 64, "image_height": 64, "lama_installed": False}),
            patch("api.views.vault.watermark.inpaint_image", return_value=(cleaned, "opencv_fast", "model_not_installed")),
            patch("api.vault.sandbox_tools.vault_thumbnails.make", return_value=True),
        ):
            dresp = self._ppost(f"/api/vault/items/{item.pk}/watermark-detect/", {}, token=self.token)
            self.assertEqual(dresp.status_code, 200)
            self.assertIn("no-store", dresp.get("Cache-Control", ""))

            rresp = self._ppost(
                f"/api/vault/items/{item.pk}/watermark-remove/",
                {"regions": [{"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2}], "save": True},
                token=self.token,
            )

        self.assertEqual(rresp.status_code, 200, rresp.content)
        body = rresp.json()
        self.assertTrue(body["saved"])
        self.assertIsNotNone(body["new_item"])
        new_item = VaultItem.objects.get(pk=body["new_item"]["id"])
        self.assertIsNone(new_item.photo_id)
        self.assertEqual(new_item.source_path, "")
        self.assertTrue(storage.item_path(self.user.pk, new_item.stored_name).is_file())
        self.assertEqual(Photo.objects.count(), 0)

    def test_ai_restore_runs_isolated_without_long_running_job(self) -> None:
        item = self._create_vault_file(name="clip.mp4", media_type=VaultItem.VIDEO, content=b"fake-video")

        def fake_download(_url, _info, dest: Path):
            dest.write_bytes(b"restored-video-bytes")

        with (
            patch("api.vault.sandbox_tools.config.load_config", return_value={
                "enabled": True,
                "comfyui_url": "http://127.0.0.1:8188",
                "default_resolution": 512,
                "default_frames": 49,
                "default_fps": 24,
                "default_prompt": "clean",
                "default_negative_prompt": "blur",
                "timeout_seconds": 60,
            }),
            patch("api.vault.sandbox_tools.config.get_effective_workflow", return_value={"1": {}}),
            patch("api.vault.sandbox_tools.comfyui_launcher.touch_comfyui_activity"),
            patch("api.vault.sandbox_tools.comfyui_launcher.ensure_comfyui_running", return_value={"ready": True, "can_auto_start": False, "managed_running": False}),
            patch("api.vault.sandbox_tools.comfyui_client.check_workflow"),
            patch("api.vault.sandbox_tools.processor.probe_media_dimensions", return_value=(64, 64, 3.0)),
            patch("api.vault.sandbox_tools.processor.extract_video_clip", side_effect=lambda _s, _st, _d, _f, dest: dest.write_bytes(b"clip")),
            patch("api.vault.sandbox_tools.processor.generate_mask_png", side_effect=lambda _w, _h, _r, dest: (dest.write_bytes(b"mask") and dest, {"x": 0, "y": 0, "w": 64, "h": 64})),
            patch("api.vault.sandbox_tools.comfyui_client.upload_file", return_value="uploaded.mp4"),
            patch("api.vault.sandbox_tools.comfyui_client.queue_prompt", return_value="prompt-1"),
            patch("api.vault.sandbox_tools.comfyui_client.poll_until_done", return_value={"filename": "out.mp4"}),
            patch("api.vault.sandbox_tools.comfyui_client.download_output", side_effect=fake_download),
            patch("api.vault.sandbox_tools.vault_thumbnails.make", return_value=True),
            patch("api.vault.sandbox_tools.threading.Thread") as mock_thread,
        ):
            def run_inline(target=None, args=(), **_kw):
                class Dummy:
                    def start(self_inner):
                        target(*args)
                return Dummy()

            mock_thread.side_effect = run_inline
            start_resp = self._ppost(
                f"/api/vault/items/{item.pk}/ai-restore/",
                {"resolution": 512, "frames": 49, "fps": 24, "start_time": 0.0},
                token=self.token,
            )
            self.assertEqual(start_resp.status_code, 202, start_resp.content)
            job_id = start_resp.json()["job_id"]

            status_resp = self._pget(f"/api/vault/ai-restore/jobs/{job_id}/", token=self.token)
            self.assertEqual(status_resp.status_code, 200, status_resp.content)
            self.assertIn("no-store", status_resp.get("Cache-Control", ""))
            status_body = status_resp.json()
            self.assertTrue(status_body["finished"])
            self.assertFalse(status_body["failed"])
            restored_id = status_body["result"]["restored_item_id"]

        restored = VaultItem.objects.get(pk=restored_id)
        self.assertIsNone(restored.photo_id)
        self.assertEqual(restored.source_path, "")
        self.assertEqual(storage.item_path(self.user.pk, restored.stored_name).read_bytes(), b"restored-video-bytes")
        # Zero LongRunningJob rows created!
        self.assertEqual(LongRunningJob.objects.count(), 0)
        self.assertEqual(Photo.objects.count(), 0)

    def test_ocr_and_aigc_review_isolated_from_8000(self) -> None:
        item = self._create_vault_file(name="secret_receipt.jpg")

        with patch.object(sandbox_tools, "extract_ocr_text_for_file", return_value="SECRET INVOICE 9988"):
            scan_ocr = self._ppost("/api/vault/ocr/scan/", {"limit": 10}, token=self.token)
        self.assertEqual(scan_ocr.status_code, 200)
        self.assertEqual(scan_ocr.json()["scanned"], 1)

        ocr_list = self._pget("/api/vault/ocr/", {"q": "INVOICE"}, token=self.token)
        self.assertEqual(ocr_list.status_code, 200)
        self.assertIn("no-store", ocr_list.get("Cache-Control", ""))
        self.assertEqual(ocr_list.json()["total"], 1)
        self.assertEqual(ocr_list.json()["items"][0]["item"]["id"], item.pk)
        self.assertIn("9988", ocr_list.json()["items"][0]["snippet"])

        # Main library OCR table & endpoint stay completely empty
        self.assertEqual(PhotoOcr.objects.count(), 0)
        main_ocr = self.client.get("/api/photos/ocr-drawer/", {"q": "INVOICE"}, SERVER_PORT=str(LIBRARY_PORT))
        self.assertEqual(main_ocr.status_code, 200)
        self.assertEqual(main_ocr.json()["items"], [])

        # Local AIGC review scan stores only in sandbox_meta.json
        with (
            patch.object(sandbox_tools, "detect_aigc_metadata", return_value=(0.95, "c2pa")),
            patch.object(sandbox_tools.visual_detectors, "is_model_installed", return_value=False),
            patch.object(sandbox_tools.visual_detectors, "unload_idle_sessions"),
        ):
            scan_rev = self._ppost("/api/vault/review/scan/", {"limit": 10}, token=self.token)
        self.assertEqual(scan_rev.status_code, 200)
        self.assertEqual(scan_rev.json()["scanned"], 1)

        rev_list = self._pget("/api/vault/review/", {"status": "pending"}, token=self.token)
        self.assertEqual(rev_list.status_code, 200)
        self.assertEqual(rev_list.json()["total"], 1)
        self.assertEqual(rev_list.json()["items"][0]["item"]["id"], item.pk)
        self.assertAlmostEqual(rev_list.json()["items"][0]["aigc_score"], 0.95)

        # Action -> confirm
        act_resp = self._ppost(
            "/api/vault/review/action/",
            {"item_ids": [item.pk], "action": "confirm"},
            token=self.token,
        )
        self.assertEqual(act_resp.status_code, 200)
        self.assertEqual(act_resp.json()["updated"], 1)

        confirmed_list = self._pget("/api/vault/review/", {"status": "confirmed"}, token=self.token)
        self.assertEqual(confirmed_list.json()["total"], 1)

        # Main library MediaReviewSignal table & endpoint stay completely empty
        self.assertEqual(MediaReviewSignal.objects.count(), 0)
        main_rev = self.client.get("/api/windows/review/aigc/", SERVER_PORT=str(LIBRARY_PORT))
        self.assertEqual(main_rev.status_code, 200)
        self.assertEqual(main_rev.json()["items"], [])
