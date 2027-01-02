"""Regression tests for 1.9.0.27 Phase 2 (#07-#09, #13-#15, duplicates kept_photo)."""

from __future__ import annotations

import datetime
import io
import tempfile
from pathlib import Path
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APITestCase

from api.models import AlbumUser, AlbumUserPhoto, Photo
from api.models.album_user_share import AlbumUserShare
from api.models.duplicate import Duplicate
from api.models.photo_share import PhotoShare
from api.tests.utils import create_test_photo, create_test_user
from api.vault import storage
from api.vault.models import VaultAlbum, VaultItem

PORT = 8001
PASSPHRASE = "correct horse battery"
AT = datetime.datetime(2024, 5, 1, 12, 0, tzinfo=datetime.UTC)


def _jpeg_upload(name: str = "secret.jpg") -> SimpleUploadedFile:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (40, 120, 200)).save(buf, "JPEG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/jpeg")


@override_settings(PRIVATE_DOOR_PORT=PORT)
class VaultReliabilityAndBoundariesTests(APITestCase):
    def setUp(self) -> None:
        self.data_tmp = tempfile.TemporaryDirectory(
            prefix="vault-rel-data-", ignore_cleanup_errors=True
        )
        self.lib_tmp = tempfile.TemporaryDirectory(
            prefix="vault-rel-lib-", ignore_cleanup_errors=True
        )
        self.addCleanup(self.data_tmp.cleanup)
        self.addCleanup(self.lib_tmp.cleanup)

        override = override_settings(BASE_DATA=self.data_tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        self.user = create_test_user(username="alice", scan_directory=self.lib_tmp.name)
        self.client.force_authenticate(user=self.user)
        self.album = VaultAlbum.objects.create(owner=self.user, title="Secret")

    def _unlock(self) -> str:
        res = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        res = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            format="json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(res.status_code, 200, res.content)
        return str(res.json()["token"])

    def _make_standalone_item(
        self, name: str = "alone.jpg", *, trashed: bool = False
    ) -> tuple[VaultItem, Path]:
        item = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name=name,
            media_type=VaultItem.PHOTO,
            size=16,
            trashed_at=timezone.now() if trashed else None,
        )
        path = storage.item_path(self.user.pk, item.stored_name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"fake-image-bytes")
        return item, path

    def test_07_purge_refuses_to_drop_records_when_unlink_fails(self) -> None:
        token = self._unlock()
        # Standalone trashed item hitting PermissionError
        standalone, standalone_path = self._make_standalone_item(
            "locked_alone.jpg", trashed=True
        )
        # Referencing trashed item hitting OSError
        ref_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        ref_item = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="locked_ref.jpg",
            media_type=VaultItem.PHOTO,
            size=32,
            photo=ref_photo,
            source_path=ref_photo.main_file.path,
            trashed_at=timezone.now(),
        )

        with mock.patch(
            "api.views.vault.os.unlink", side_effect=PermissionError("file locked")
        ):
            res = self.client.post(
                "/api/vault/items/purge/",
                {"item_ids": [standalone.pk]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["purged"], 0)
        self.assertEqual(body["failed_count"], 1)
        self.assertEqual(body["failed"][0]["id"], standalone.pk)
        self.assertIn("file locked", body["failed"][0]["reason"])
        self.assertTrue(VaultItem.objects.filter(pk=standalone.pk).exists())
        self.assertTrue(standalone_path.exists())

        with mock.patch(
            "api.views.vault.os.unlink", side_effect=OSError("io failure")
        ):
            res_ref = self.client.post(
                "/api/vault/items/purge/",
                {"item_ids": [ref_item.pk]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(res_ref.status_code, 200, res_ref.content)
        body_ref = res_ref.json()
        self.assertEqual(body_ref["purged"], 0)
        self.assertEqual(body_ref["failed_count"], 1)
        self.assertEqual(body_ref["failed"][0]["id"], ref_item.pk)
        self.assertIn("io failure", body_ref["failed"][0]["reason"])
        ref_item.refresh_from_db()
        self.assertEqual(ref_item.photo_id, ref_photo.pk)
        self.assertTrue(Photo.objects.filter(pk=ref_photo.pk).exists())

    def test_07_purge_succeeds_when_disk_file_already_missing(self) -> None:
        token = self._unlock()
        standalone, standalone_path = self._make_standalone_item(
            "already_gone.jpg", trashed=True
        )
        standalone_path.unlink()

        res = self.client.post(
            "/api/vault/items/purge/",
            {"item_ids": [standalone.pk]},
            format="json",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["purged"], 1)
        self.assertEqual(body["failed_count"], 0)
        self.assertEqual(body["failed"], [])
        self.assertFalse(VaultItem.objects.filter(pk=standalone.pk).exists())

        ref_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        ref_item = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="missing_ref.jpg",
            media_type=VaultItem.PHOTO,
            size=32,
            photo=ref_photo,
            source_path=ref_photo.main_file.path,
            trashed_at=timezone.now(),
        )
        with mock.patch(
            "api.views.vault.os.unlink", side_effect=FileNotFoundError("gone")
        ):
            res_ref = self.client.post(
                "/api/vault/items/purge/",
                {"item_ids": [ref_item.pk]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(res_ref.status_code, 200, res_ref.content)
        self.assertEqual(res_ref.json()["purged"], 1)
        self.assertEqual(res_ref.json()["failed_count"], 0)
        self.assertFalse(VaultItem.objects.filter(pk=ref_item.pk).exists())
        self.assertFalse(Photo.objects.filter(pk=ref_photo.pk).exists())

    def test_08_move_out_preserves_item_and_rolls_back_on_failure(self) -> None:
        token = self._unlock()

        # Case 1: standalone item where create_new_image fails / returns None
        standalone, standalone_path = self._make_standalone_item("restore_fail.jpg")
        uploads_dir = Path(self.lib_tmp.name) / "uploads"

        for side_effect in (RuntimeError("db boom"), None):
            kwargs = (
                {"side_effect": side_effect}
                if isinstance(side_effect, Exception)
                else {"return_value": None}
            )
            with mock.patch(
                "api.directory_watcher.file_handlers.create_new_image", **kwargs
            ):
                res = self.client.post(
                    "/api/vault/items/move-out/",
                    {"item_ids": [standalone.pk]},
                    format="json",
                    HTTP_X_VAULT_TOKEN=token,
                    SERVER_PORT=str(PORT),
                )
            self.assertEqual(res.status_code, 200, res.content)
            body = res.json()
            self.assertEqual(body["moved"], 0)
            self.assertEqual(body["failed_count"], 1)
            self.assertEqual(body["failed"][0]["id"], standalone.pk)
            standalone.refresh_from_db()
            self.assertEqual(standalone.source_path, "")
            self.assertTrue(standalone_path.exists())
            leftovers = list(uploads_dir.iterdir()) if uploads_dir.exists() else []
            self.assertEqual(leftovers, [])

        # Case 2: referencing item with source_path but photo=None
        existing_file = Path(self.lib_tmp.name) / "ref_only.jpg"
        existing_file.write_bytes(b"img")
        ref_no_photo = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="ref_only.jpg",
            media_type=VaultItem.PHOTO,
            size=3,
            source_path=str(existing_file),
        )
        with mock.patch(
            "api.directory_watcher.file_handlers.create_new_image",
            side_effect=RuntimeError("index failed"),
        ):
            res_ref = self.client.post(
                "/api/vault/items/move-out/",
                {"item_ids": [ref_no_photo.pk]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(res_ref.status_code, 200, res_ref.content)
        self.assertEqual(res_ref.json()["moved"], 0)
        self.assertEqual(res_ref.json()["failed_count"], 1)
        self.assertTrue(VaultItem.objects.filter(pk=ref_no_photo.pk).exists())

        # Case 3: referencing item with photo_id whose Photo restore update fails
        ref_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        ref_with_photo = VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="ref_photo.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=ref_photo,
            source_path=ref_photo.main_file.path,
        )
        with mock.patch(
            "api.views.vault.Photo.objects.owned_by",
            side_effect=RuntimeError("restore update failed"),
        ):
            res_photo = self.client.post(
                "/api/vault/items/move-out/",
                {"item_ids": [ref_with_photo.pk]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(res_photo.status_code, 200, res_photo.content)
        self.assertEqual(res_photo.json()["moved"], 0)
        self.assertEqual(res_photo.json()["failed_count"], 1)
        self.assertTrue(VaultItem.objects.filter(pk=ref_with_photo.pk).exists())
        ref_photo.refresh_from_db()
        self.assertTrue(ref_photo.out_of_library)
        self.assertTrue(ref_photo.hidden)

    def test_08_direct_upload_target_folder_cleans_file_on_failure(self) -> None:
        token = self._unlock()
        target_dir = Path(self.lib_tmp.name) / "secret_target"
        target_dir.mkdir(parents=True, exist_ok=True)
        photos_before = Photo.objects.count()
        items_before = VaultItem.objects.count()

        # Failure 1: create_new_image returns None
        with mock.patch(
            "api.directory_watcher.file_handlers.create_new_image",
            return_value=None,
        ):
            res_none = self.client.post(
                "/api/vault/items/",
                {"file": _jpeg_upload("none.jpg"), "target_folder": str(target_dir)},
                format="multipart",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertGreaterEqual(res_none.status_code, 400)
        self.assertEqual(list(target_dir.iterdir()), [])
        self.assertEqual(Photo.objects.count(), photos_before)
        self.assertEqual(VaultItem.objects.count(), items_before)

        # Failure 2: create_new_image raises RuntimeError
        with mock.patch(
            "api.directory_watcher.file_handlers.create_new_image",
            side_effect=RuntimeError("indexer crashed"),
        ):
            res_err = self.client.post(
                "/api/vault/items/",
                {"file": _jpeg_upload("err.jpg"), "target_folder": str(target_dir)},
                format="multipart",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertGreaterEqual(res_err.status_code, 400)
        self.assertEqual(list(target_dir.iterdir()), [])
        self.assertEqual(Photo.objects.count(), photos_before)
        self.assertEqual(VaultItem.objects.count(), items_before)

        # Failure 3: VaultItem.objects.create fails after Photo creation
        with mock.patch(
            "api.views.vault.VaultItem.objects.create",
            side_effect=RuntimeError("vault row failed"),
        ):
            res_item = self.client.post(
                "/api/vault/items/",
                {"file": _jpeg_upload("item.jpg"), "target_folder": str(target_dir)},
                format="multipart",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertGreaterEqual(res_item.status_code, 400)
        self.assertEqual(list(target_dir.iterdir()), [])
        self.assertEqual(Photo.objects.count(), photos_before)
        self.assertEqual(VaultItem.objects.count(), items_before)

    def test_13_api_exists_excludes_private_photos_on_8000(self) -> None:
        lib_photo = create_test_photo(owner=self.user, exif_timestamp=AT)
        ool_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        drifted_vault_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=False, hidden=False
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="linked.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=drifted_vault_photo,
            source_path=drifted_vault_photo.main_file.path,
        )

        res_lib = self.client.get(
            f"/api/exists/{lib_photo.image_hash}/", SERVER_PORT="8000"
        )
        self.assertEqual(res_lib.status_code, 200)
        self.assertEqual(
            res_lib.json(), {"exists": True, "photo_id": str(lib_photo.pk)}
        )

        for secret in (ool_photo, drifted_vault_photo):
            res = self.client.get(
                f"/api/exists/{secret.image_hash}/", SERVER_PORT="8000"
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json(), {"exists": False, "photo_id": None})

    def test_14_public_photo_and_album_shares_resist_hidden_drift(self) -> None:
        normal_photo = create_test_photo(owner=self.user, exif_timestamp=AT)
        ool_drift = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=False
        )
        linked_drift = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=False, hidden=False
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="linked_drift.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=linked_drift,
            source_path=linked_drift.main_file.path,
        )

        normal_share = PhotoShare.objects.create(photo=normal_photo, enabled=True)
        ool_share = PhotoShare.objects.create(photo=ool_drift, enabled=True)
        linked_share = PhotoShare.objects.create(photo=linked_drift, enabled=True)

        # Share list excludes private shares
        list_res = self.client.get("/api/photo/share/list/", SERVER_PORT="8000")
        self.assertEqual(list_res.status_code, 200, list_res.content)
        listed_ids = {row["photo_id"] for row in list_res.json()["results"]}
        self.assertEqual(listed_ids, {str(normal_photo.pk)})

        # Anonymous public single photo and media refuse drifted private shares
        anon = self.client_class()
        self.assertEqual(
            anon.get(
                f"/api/public/photo/{normal_share.slug}/", SERVER_PORT="8000"
            ).status_code,
            200,
        )
        for private_share in (ool_share, linked_share):
            self.assertEqual(
                anon.get(
                    f"/api/public/photo/{private_share.slug}/", SERVER_PORT="8000"
                ).status_code,
                404,
            )
            self.assertEqual(
                anon.get(
                    f"/api/public/photo/{private_share.slug}/media/thumbnail/",
                    SERVER_PORT="8000",
                ).status_code,
                404,
            )

        # Public album excludes drifted private photos
        album = AlbumUser.objects.create(owner=self.user, title="Shared Album")
        AlbumUserPhoto.objects.create(
            albumuser=album, photo=normal_photo, added_by=self.user
        )
        AlbumUserPhoto.objects.create(
            albumuser=album, photo=ool_drift, added_by=self.user
        )
        AlbumUserPhoto.objects.create(
            albumuser=album, photo=linked_drift, added_by=self.user
        )
        album_share = AlbumUserShare.objects.create(album=album, enabled=True)

        album_res = anon.get(
            f"/api/public/albums/s/{album_share.slug}/", SERVER_PORT="8000"
        )
        self.assertEqual(album_res.status_code, 200, album_res.content)
        shown_hashes = {
            item["image_hash"]
            for group in album_res.json()["results"]["grouped_photos"]
            for item in group["items"]
        }
        self.assertEqual(shown_hashes, {normal_photo.image_hash})

        for secret in (ool_drift, linked_drift):
            detail_res = anon.get(
                f"/api/public/albums/s/{album_share.slug}/photos/{secret.image_hash}/",
                SERVER_PORT="8000",
            )
            self.assertEqual(detail_res.status_code, 404)

    def test_15_trash_delete_isolates_private_photos_on_8000(self) -> None:
        normal = create_test_photo(owner=self.user, exif_timestamp=AT, in_trashcan=True)
        ool = create_test_photo(
            owner=self.user,
            exif_timestamp=AT,
            in_trashcan=True,
            out_of_library=True,
            hidden=True,
        )
        linked = create_test_photo(
            owner=self.user,
            exif_timestamp=AT,
            in_trashcan=True,
            out_of_library=False,
            hidden=False,
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="linked_trash.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=linked,
            source_path=linked.main_file.path,
        )

        # By image_hashes
        res = self.client.delete(
            "/api/photosedit/delete/",
            {
                "image_hashes": [normal.image_hash, ool.image_hash, linked.image_hash],
            },
            format="json",
            SERVER_PORT="8000",
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["deleted"], [normal.image_hash])
        self.assertEqual(
            set(body["not_deleted"]), {ool.image_hash, linked.image_hash}
        )
        normal.refresh_from_db()
        ool.refresh_from_db()
        linked.refresh_from_db()
        self.assertTrue(normal.removed)
        self.assertFalse(ool.removed)
        self.assertFalse(linked.removed)

        # By select_all
        res_all = self.client.delete(
            "/api/photosedit/delete/",
            {"select_all": True, "query": {}, "excluded_hashes": []},
            format="json",
            SERVER_PORT="8000",
        )
        self.assertEqual(res_all.status_code, 200, res_all.content)
        self.assertEqual(res_all.json()["count"], 0)
        ool.refresh_from_db()
        linked.refresh_from_db()
        self.assertFalse(ool.removed)
        self.assertFalse(linked.removed)

    def test_duplicates_kept_photo_and_preview_hide_private_photos(self) -> None:
        normal_a = create_test_photo(owner=self.user, exif_timestamp=AT)
        normal_b = create_test_photo(owner=self.user, exif_timestamp=AT)
        ool_kept = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=True, hidden=False
        )
        linked_kept = create_test_photo(
            owner=self.user, exif_timestamp=AT, out_of_library=False, hidden=False
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.user,
            name="dup_linked.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=linked_kept,
            source_path=linked_kept.main_file.path,
        )

        dup_ool = Duplicate.objects.create(
            owner=self.user,
            duplicate_type=Duplicate.DuplicateType.EXACT_COPY,
            review_status=Duplicate.ReviewStatus.RESOLVED,
            kept_photo=ool_kept,
        )
        dup_ool.photos.add(normal_a, normal_b, ool_kept)

        dup_linked = Duplicate.objects.create(
            owner=self.user,
            duplicate_type=Duplicate.DuplicateType.EXACT_COPY,
            review_status=Duplicate.ReviewStatus.RESOLVED,
            kept_photo=linked_kept,
        )
        dup_linked.photos.add(normal_a, normal_b, linked_kept)

        list_res = self.client.get("/api/duplicates/", SERVER_PORT="8000")
        self.assertEqual(list_res.status_code, 200, list_res.content)
        rows = {row["id"]: row for row in list_res.json()["results"]}
        self.assertIn(str(dup_ool.id), rows)
        self.assertIn(str(dup_linked.id), rows)

        for dup, secret in ((dup_ool, ool_kept), (dup_linked, linked_kept)):
            row = rows[str(dup.id)]
            self.assertIsNone(row["kept_photo"])
            self.assertEqual(row["photo_count"], 2)
            preview_hashes = {p["image_hash"] for p in row["preview_photos"]}
            self.assertNotIn(secret.image_hash, preview_hashes)
            self.assertEqual(preview_hashes, {normal_a.image_hash, normal_b.image_hash})

            detail_res = self.client.get(
                f"/api/duplicates/{dup.id}/", SERVER_PORT="8000"
            )
            self.assertEqual(detail_res.status_code, 200, detail_res.content)
            detail = detail_res.json()
            self.assertIsNone(detail["kept_photo_hash"])
            detail_hashes = {p["image_hash"] for p in detail["photos"]}
            self.assertNotIn(secret.image_hash, detail_hashes)
            self.assertNotEqual(detail["suggested_photo_hash"], secret.image_hash)
            self.assertFalse(any(p["is_kept"] for p in detail["photos"]))
