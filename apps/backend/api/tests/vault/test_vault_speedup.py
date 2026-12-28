from __future__ import annotations

import hashlib
import io
import shutil
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from api.directory_watcher import file_handlers
from api.models.photo import Photo
from api.models.task_queue import QueuedTask
from api.models.thumbnail import Thumbnail
from api.tests.utils import create_test_photo, create_test_user
from api.vault import importing, thumbnails as vault_thumbnails
from api.vault.models import VaultAlbum, VaultItem

PASSPHRASE = "correct horse battery"
PORT = 8001


def _jpeg_bytes(size: tuple[int, int] = (96, 64), color: tuple[int, int, int] = (30, 120, 200)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "JPEG")
    return buf.getvalue()


@override_settings(PRIVATE_DOOR_PORT=PORT)
class VaultSpeedupTest(APITestCase):
    def setUp(self) -> None:
        self.data_root = tempfile.mkdtemp(prefix="vault-speedup-")
        self.library_root = tempfile.mkdtemp(prefix="vault-lib-")
        override = override_settings(BASE_DATA=self.data_root)
        override.enable()
        self.addCleanup(shutil.rmtree, self.data_root, ignore_errors=True)
        self.addCleanup(shutil.rmtree, self.library_root, ignore_errors=True)
        self.addCleanup(override.disable)

        self.user = create_test_user(scan_directory=self.library_root)
        self.client.force_authenticate(user=self.user)
        self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            format="json",
        )
        unlocked = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            format="json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(unlocked.status_code, 200, unlocked.content)
        self.token = str(unlocked.json()["token"])
        self.album = VaultAlbum.objects.create(owner=self.user, title="Fast")

    def test_create_new_image_passes_hash_value_and_skips_rehash(self) -> None:
        img_path = Path(self.library_root) / "single.jpg"
        data = _jpeg_bytes()
        img_path.write_bytes(data)
        expected_hash = hashlib.md5(data).hexdigest() + str(self.user.id)

        with (
            patch.object(file_handlers, "calculate_hash", wraps=file_handlers.calculate_hash) as calc_mock,
            patch.object(file_handlers, "get_or_create_file", wraps=file_handlers.get_or_create_file) as get_file_mock,
        ):
            photo = file_handlers.create_new_image(
                self.user, str(img_path), hash_value=expected_hash
            )

        self.assertIsNotNone(photo)
        calc_mock.assert_not_called()
        get_file_mock.assert_called_once()
        _, kwargs = get_file_mock.call_args
        self.assertEqual(kwargs.get("hash_value"), expected_hash)

    def test_import_marks_hidden_immediately_and_enqueues_thumbnails(self) -> None:
        photo = create_test_photo(owner=self.user)

        with (
            patch("api.vault.thumbnails.make") as sync_make,
            patch("api.jobs.queue.enqueue_task") as enqueue_mock,
        ):
            result = importing.import_photos(self.user, self.album, [photo])

        self.assertEqual(result["imported"], 1)
        self.assertEqual(result["queued_thumbs"], 1)
        sync_make.assert_not_called()
        enqueue_mock.assert_called_once()
        photo.refresh_from_db()
        self.assertTrue(photo.out_of_library)
        self.assertTrue(photo.hidden)
        self.assertFalse(photo.in_trashcan)

    def test_direct_upload_default_branch_enqueues_thumb_without_sync_make(self) -> None:
        data = _jpeg_bytes()
        upload = SimpleUploadedFile("direct.jpg", data, content_type="image/jpeg")

        with (
            patch("api.vault.thumbnails.make") as sync_make,
            patch("api.jobs.queue.enqueue_task") as enqueue_mock,
        ):
            response = self.client.post(
                "/api/vault/items/",
                {"file": upload},
                format="multipart",
                HTTP_X_VAULT_TOKEN=self.token,
                SERVER_PORT=str(PORT),
            )

        self.assertEqual(response.status_code, 201, response.content)
        sync_make.assert_not_called()
        enqueue_mock.assert_called_once()
        self.assertFalse(response.json()["item"]["has_thumb"])

    def test_direct_upload_target_folder_hashes_in_stream_hides_and_enqueues(self) -> None:
        data = _jpeg_bytes()
        expected_hash = hashlib.md5(data).hexdigest() + str(self.user.id)
        upload = SimpleUploadedFile("folder.jpg", data, content_type="image/jpeg")
        target_dir = Path(self.library_root) / "secret"

        with (
            patch("api.directory_watcher.file_handlers.calculate_hash") as calc_mock,
            patch("api.vault.thumbnails.make") as sync_make,
            patch("api.jobs.queue.enqueue_task") as enqueue_mock,
        ):
            response = self.client.post(
                "/api/vault/items/",
                {"file": upload, "target_folder": str(target_dir)},
                format="multipart",
                HTTP_X_VAULT_TOKEN=self.token,
                SERVER_PORT=str(PORT),
            )

        self.assertEqual(response.status_code, 201, response.content)
        calc_mock.assert_not_called()
        sync_make.assert_not_called()
        enqueue_mock.assert_called_once()
        item = VaultItem.objects.get(pk=response.json()["item"]["id"])
        self.assertIsNotNone(item.photo_id)
        photo = Photo.objects.get(pk=item.photo_id)
        self.assertEqual(photo.main_file.hash, expected_hash)
        self.assertTrue(photo.out_of_library)
        self.assertTrue(photo.hidden)

    def test_thumbnail_make_reuses_existing_thumbnail_big(self) -> None:
        from django.conf import settings

        photo = create_test_photo(owner=self.user)
        big_dir = Path(settings.MEDIA_ROOT) / "thumbnails_big"
        big_dir.mkdir(parents=True, exist_ok=True)
        rel_name = f"thumbnails_big/{photo.image_hash}.webp"
        big_path = Path(settings.MEDIA_ROOT) / rel_name
        self.addCleanup(lambda: big_path.unlink(missing_ok=True))
        Image.new("RGB", (600, 400), (10, 200, 30)).save(big_path, "JPEG")

        thumb, _ = Thumbnail.objects.get_or_create(photo=photo)
        thumb.thumbnail_big.name = rel_name
        thumb.save(update_fields=["thumbnail_big"])

        item = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="reused.mp4",
            media_type=VaultItem.VIDEO,
            size=1234,
            photo=photo,
            source_path=photo.main_file.path,
        )

        with patch("api.video.frames.grab_frame") as grab_mock:
            created = vault_thumbnails.make(item, photo.main_file.path)

        self.assertTrue(created)
        grab_mock.assert_not_called()

    def test_thumb_status_endpoint_is_locked_to_unlocked_8001_only(self) -> None:
        QueuedTask.objects.create(
            func="api.vault.thumbnails.make_for_item_task",
            dedupe_key=f"vault-thumb:{self.user.pk}:1",
        )
        QueuedTask.objects.create(
            func="api.vault.thumbnails.make_for_item_task",
            dedupe_key=f"vault-thumb:{self.user.pk + 999}:1",
        )

        # Port 8000 must never leak vault pending counts
        lib_resp = self.client.get(
            "/api/vault/thumbs/status/",
            HTTP_X_VAULT_TOKEN=self.token,
        )
        self.assertEqual(lib_resp.status_code, 403)

        # Port 8001 without token -> 403 vault_locked
        locked_resp = self.client.get(
            "/api/vault/thumbs/status/",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(locked_resp.status_code, 403)
        self.assertEqual(locked_resp.json()["errors"][0]["code"], "vault_locked")
        self.assertIn("no-store", locked_resp["Cache-Control"])

        # Port 8001 with valid token -> owner's pending count only
        ok_resp = self.client.get(
            "/api/vault/thumbs/status/",
            HTTP_X_VAULT_TOKEN=self.token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(ok_resp.status_code, 200, ok_resp.content)
        self.assertEqual(ok_resp.json(), {"pending": 1})
        self.assertIn("no-store", ok_resp["Cache-Control"])
