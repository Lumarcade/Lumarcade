"""Security hardening regression tests for 1.9.0.27 Phase 1 (#01-#06)."""

from __future__ import annotations

import datetime
import io
import shutil
import tempfile
from pathlib import Path

from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from api.models import MovieItem, MovieLibraryConfig, Photo
from api.movies import scanner
from api.tests.utils import create_test_file, create_test_photo, create_test_user
from api.vault import storage, thumbnails as vault_thumbnails
from api.vault.models import VaultAlbum, VaultItem

PORT = 8001
PASSPHRASE = "correct horse battery"
DAY_ID = 20240501
AT = datetime.datetime(2024, 5, 1, 12, 0, tzinfo=datetime.UTC)


def _jpeg_upload(name: str = "secret.jpg"):
    from django.core.files.uploadedfile import SimpleUploadedFile

    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (40, 120, 200)).save(buf, "JPEG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/jpeg")


@override_settings(PRIVATE_DOOR_PORT=PORT)
class VaultSecurityHardeningTests(APITestCase):
    def setUp(self) -> None:
        self.data_tmp = tempfile.TemporaryDirectory(
            prefix="vault-hardening-data-", ignore_cleanup_errors=True
        )
        self.movie_tmp = tempfile.TemporaryDirectory(
            prefix="vault-hardening-movies-", ignore_cleanup_errors=True
        )
        self.addCleanup(self.data_tmp.cleanup)
        self.addCleanup(self.movie_tmp.cleanup)

        override = override_settings(BASE_DATA=self.data_tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        self.user_a = create_test_user(username="alice")
        self.user_b = create_test_user(username="bob")
        self.admin = create_test_user(username="admin", is_staff=True, is_superuser=True)

        self.client.force_authenticate(user=self.user_a)
        self.library_photo = create_test_photo(owner=self.user_a, exif_timestamp=AT)
        self.vault_photo = create_test_photo(owner=self.user_a, exif_timestamp=AT)
        self.non_vault_out = create_test_photo(
            owner=self.user_a,
            exif_timestamp=AT,
            out_of_library=True,
            hidden=True,
        )

    def _set_passphrase(self, user=None) -> None:
        self.client.force_authenticate(user=user or self.user_a)
        res = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)

    def _unlock(self, user=None, *, port: int | None = PORT) -> str:
        self.client.force_authenticate(user=user or self.user_a)
        extra = {"SERVER_PORT": str(port)} if port is not None else {}
        res = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            format="json",
            **extra,
        )
        self.assertEqual(res.status_code, 200, res.content)
        return str(res.json()["token"])

    def test_01_02_03_vault_imported_photo_isolated_on_8000_and_not_restorable(self) -> None:
        self._set_passphrase(self.user_a)
        token = self._unlock(self.user_a)
        album = VaultAlbum.objects.create(owner=self.user_a, title="Secret")

        imp = self.client.post(
            "/api/vault/import/",
            {"album_id": album.pk, "image_hashes": [self.vault_photo.image_hash]},
            format="json",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(imp.status_code, 200, imp.content)
        self.assertEqual(imp.json()["imported"], 1)

        self.vault_photo.refresh_from_db()
        self.assertTrue(self.vault_photo.out_of_library)
        self.assertTrue(self.vault_photo.hidden)
        self.assertTrue(VaultItem.objects.filter(photo=self.vault_photo).exists())

        # Port 8000: normal day list & PhotoViewSet list exclude the vault-linked photo.
        days = self.client.get(f"/api/days/{DAY_ID}/photos/", SERVER_PORT="8000")
        self.assertEqual(days.status_code, 200, days.content)
        day_ids = [str(item["id"]) for item in days.json()["items"]]
        self.assertIn(str(self.library_photo.pk), day_ids)
        self.assertNotIn(str(self.vault_photo.pk), day_ids)

        listed = self.client.get("/api/photos/", SERVER_PORT="8000")
        self.assertEqual(listed.status_code, 200, listed.content)
        listed_hashes = {row["image_hash"] for row in listed.json()["results"]}
        self.assertIn(self.library_photo.image_hash, listed_hashes)
        self.assertNotIn(self.vault_photo.image_hash, listed_hashes)

        # Port 8000: out-of-library list hides vault-linked photo but keeps non-vault one.
        ool = self.client.get("/api/library/out-of-library/list/", SERVER_PORT="8000")
        self.assertEqual(ool.status_code, 200, ool.content)
        ool_hashes = {row["image_hash"] for row in ool.json()["results"]}
        self.assertNotIn(self.vault_photo.image_hash, ool_hashes)
        self.assertIn(self.non_vault_out.image_hash, ool_hashes)

        # Port 8000: detail, summary, edit, and media endpoints refuse vault-linked & out_of_library photos.
        for target_photo in (self.vault_photo, self.non_vault_out):
            for url in (
                f"/api/photos/{target_photo.image_hash}/",
                f"/api/photos/{target_photo.image_hash}/summary/",
                f"/api/photos/edit/{target_photo.image_hash}/",
                f"/media/photos/{target_photo.image_hash}",
                f"/media/square_thumbnails/{target_photo.image_hash}.webp",
                f"/media/thumbnails_big/{target_photo.image_hash}.webp",
            ):
                with self.subTest(url=url):
                    res = self.client.get(url, SERVER_PORT="8000")
                    self.assertIn(res.status_code, (403, 404), f"{url} -> {res.status_code}")

        # Port 8000: bulk restore by image_hashes and select_all cannot restore vault-linked photo.
        res_hashes = self.client.post(
            "/api/library/out-of-library/",
            {"image_hashes": [self.vault_photo.image_hash], "out": False},
            format="json",
            SERVER_PORT="8000",
        )
        self.assertEqual(res_hashes.status_code, 200, res_hashes.content)
        self.assertEqual(res_hashes.json()["count"], 0)

        res_select_all = self.client.post(
            "/api/library/out-of-library/",
            {"select_all": True, "query": {}, "image_hashes": [], "excluded_hashes": [], "out": False},
            format="json",
            SERVER_PORT="8000",
        )
        self.assertEqual(res_select_all.status_code, 200, res_select_all.content)
        self.assertEqual(res_select_all.json()["count"], 0)

        self.vault_photo.refresh_from_db()
        self.non_vault_out.refresh_from_db()
        self.assertTrue(self.vault_photo.out_of_library)
        self.assertTrue(self.vault_photo.hidden)
        self.assertTrue(self.non_vault_out.out_of_library)
        self.assertTrue(VaultItem.objects.filter(photo=self.vault_photo).exists())

        # Non-vault out-of-library photo can still be explicitly restored by hash.
        res_non_vault = self.client.post(
            "/api/library/out-of-library/",
            {"image_hashes": [self.non_vault_out.image_hash], "out": False},
            format="json",
            SERVER_PORT="8000",
        )
        self.assertEqual(res_non_vault.status_code, 200, res_non_vault.content)
        self.assertEqual(res_non_vault.json()["count"], 1)
        self.non_vault_out.refresh_from_db()
        self.assertFalse(self.non_vault_out.out_of_library)

        # Unlocked 8001: owner CAN view the private photo detail/list/media.
        self.client.cookies["vault_grant"] = token
        p_detail = self.client.get(
            f"/api/photos/{self.vault_photo.image_hash}/",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(p_detail.status_code, 200, p_detail.content)
        p_days = self.client.get(f"/api/days/{DAY_ID}/photos/", SERVER_PORT=str(PORT))
        self.assertEqual(p_days.status_code, 200, p_days.content)
        self.assertIn(
            str(self.vault_photo.pk),
            [str(item["id"]) for item in p_days.json()["items"]],
        )

    def test_04_private_door_grant_bound_to_signed_in_account(self) -> None:
        self._set_passphrase(self.user_a)
        token_a = self._unlock(self.user_a)
        album_a = VaultAlbum.objects.create(owner=self.user_a, title="Alice Private")
        jwt_b = str(RefreshToken.for_user(self.user_b).access_token)

        # (a) force_authenticate(user=B) with A's grant cookie and header
        self.client.force_authenticate(user=self.user_b)
        self.client.cookies["vault_grant"] = token_a
        for url in ("/api/days/", "/api/vault/albums/", "/api/vault/items/", f"/media/photos/{self.library_photo.image_hash}"):
            with self.subTest(mode="force_auth", url=url):
                res = self.client.get(url, SERVER_PORT=str(PORT), HTTP_X_VAULT_TOKEN=token_a)
                self.assertEqual(res.status_code, 403, res.content)
                self.assertEqual(res.json()["errors"][0]["code"], "vault_locked")

        # Document route shows locked page for B carrying A's grant.
        doc = self.client.get("/", SERVER_PORT=str(PORT))
        self.assertEqual(doc.status_code, 200)
        self.assertIn("私密相册", doc.content.decode())

        # (b) Authorization: Bearer <B JWT>
        self.client.force_authenticate(user=None)
        self.client.cookies.pop("jwt", None)
        res_bearer = self.client.get(
            "/api/vault/albums/",
            SERVER_PORT=str(PORT),
            HTTP_AUTHORIZATION=f"Bearer {jwt_b}",
            HTTP_X_VAULT_TOKEN=token_a,
        )
        self.assertEqual(res_bearer.status_code, 403, res_bearer.content)

        # (c) Cookie: jwt=<B JWT>
        self.client.cookies["jwt"] = jwt_b
        res_cookie = self.client.get(
            "/api/days/",
            SERVER_PORT=str(PORT),
            HTTP_X_VAULT_TOKEN=token_a,
        )
        self.assertEqual(res_cookie.status_code, 403, res_cookie.content)
        self.client.cookies.pop("jwt", None)

        # (d) Django session login as B
        self.client.force_login(self.user_b)
        res_session = self.client.get(
            "/api/days/",
            SERVER_PORT=str(PORT),
            HTTP_X_VAULT_TOKEN=token_a,
        )
        self.assertEqual(res_session.status_code, 403, res_session.content)
        self.client.logout()

        # Owner A with A's own grant still succeeds.
        self.client.force_authenticate(user=self.user_a)
        ok = self.client.get(
            "/api/vault/albums/",
            SERVER_PORT=str(PORT),
            HTTP_X_VAULT_TOKEN=token_a,
        )
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual([a["id"] for a in ok.json()["results"]], [album_a.pk])

    def test_05_lock_immediately_revokes_signed_vault_media_urls(self) -> None:
        self._set_passphrase(self.user_a)
        token_1 = self._unlock(self.user_a)
        album_res = self.client.post(
            "/api/vault/albums/",
            {"title": "Media"},
            format="json",
            HTTP_X_VAULT_TOKEN=token_1,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(album_res.status_code, 201, album_res.content)
        album_id = int(album_res.json()["id"])

        up = self.client.post(
            f"/api/vault/albums/{album_id}/items/",
            {"file": _jpeg_upload()},
            format="multipart",
            HTTP_X_VAULT_TOKEN=token_1,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(up.status_code, 201, up.content)
        item_row = VaultItem.objects.get(pk=up.json()["item"]["id"])
        vault_thumbnails.make(
            item_row, str(storage.item_path(item_row.owner_id, item_row.stored_name))
        )
        listed_1 = self.client.get(
            "/api/vault/items/",
            HTTP_X_VAULT_TOKEN=token_1,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(listed_1.status_code, 200, listed_1.content)
        item_1 = listed_1.json()["results"][0]
        file_url_1 = str(item_1["file_url"])
        thumb_url_1 = str(item_1["thumb_url"])
        self.assertTrue(item_1["has_thumb"])

        # Unlocked: anonymous <img>/<video> fetches succeed, and thumb is no-store.
        self.client.force_authenticate(user=None)
        f1 = self.client.get(file_url_1)
        t1 = self.client.get(thumb_url_1)
        try:
            self.assertEqual(f1.status_code, 200)
            self.assertEqual(t1.status_code, 200)
            self.assertIn("no-store", t1["Cache-Control"])
        finally:
            f1.close()
            t1.close()

        # Lock immediately revokes old signed URLs.
        self.client.force_authenticate(user=self.user_a)
        lock = self.client.post(
            "/api/vault/lock/",
            HTTP_X_VAULT_TOKEN=token_1,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(lock.status_code, 204)

        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(file_url_1).status_code, 403)
        self.assertEqual(self.client.get(thumb_url_1).status_code, 403)

        # Re-unlock: new URLs succeed, old URLs remain 403.
        token_2 = self._unlock(self.user_a)
        listed = self.client.get(
            "/api/vault/items/",
            HTTP_X_VAULT_TOKEN=token_2,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(listed.status_code, 200, listed.content)
        item_2 = listed.json()["results"][0]
        file_url_2 = str(item_2["file_url"])
        thumb_url_2 = str(item_2["thumb_url"])

        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(file_url_1).status_code, 403)
        self.assertEqual(self.client.get(thumb_url_1).status_code, 403)
        f2 = self.client.get(file_url_2)
        t2 = self.client.get(thumb_url_2)
        try:
            self.assertEqual(f2.status_code, 200)
            self.assertEqual(t2.status_code, 200)
        finally:
            f2.close()
            t2.close()

    def test_06_movie_library_permissions_and_private_exclusion(self) -> None:
        movie_root = Path(self.movie_tmp.name).resolve()
        normal_video = movie_root / "NormalMovie.2024.mp4"
        vault_ref_video = movie_root / "VaultRef.2024.mp4"
        ool_video = movie_root / "OutOfLibrary.2024.mp4"
        for vid in (normal_video, vault_ref_video, ool_video):
            vid.write_bytes(b"0123456789ABCDEF" * 32)

        # Also create a file inside vault_root.
        vault_dir_video = storage.owner_root(self.user_a.pk) / "secret_vault.mp4"
        vault_dir_video.parent.mkdir(parents=True, exist_ok=True)
        vault_dir_video.write_bytes(b"SECRET_VAULT_BYTES" * 16)
        self.addCleanup(shutil.rmtree, str(storage.vault_root()), ignore_errors=True)

        db_dir = Path(self.data_tmp.name) / "db"
        db_dir.mkdir(parents=True, exist_ok=True)

        # Non-admin cannot change root or trigger scan.
        self.client.force_authenticate(user=self.user_a)
        patch_denied = self.client.patch(
            "/api/windows/movies/config/",
            {"root_path": str(movie_root)},
            format="json",
        )
        self.assertEqual(patch_denied.status_code, 403)
        scan_denied = self.client.post("/api/windows/movies/scan/", format="json")
        self.assertEqual(scan_denied.status_code, 403)

        # Admin cannot set vault, owner_root, db dir, BASE_DATA, or parent of BASE_DATA.
        self.client.force_authenticate(user=self.admin)
        for bad_root in (
            str(storage.vault_root()),
            str(storage.owner_root(self.user_a.pk)),
            str(db_dir),
            str(self.data_tmp.name),
            str(Path(self.data_tmp.name).parent),
        ):
            with self.subTest(bad_root=bad_root):
                bad = self.client.patch(
                    "/api/windows/movies/config/",
                    {"root_path": bad_root},
                    format="json",
                )
                self.assertEqual(bad.status_code, 400, bad.content)

        # Admin configures safe movie root and scans.
        ok_cfg = self.client.patch(
            "/api/windows/movies/config/",
            {"root_path": str(movie_root)},
            format="json",
        )
        self.assertEqual(ok_cfg.status_code, 200, ok_cfg.content)

        # Mark two videos as private via VaultItem.source_path and Photo(out_of_library=True).
        VaultItem.objects.create(
            owner=self.user_a,
            name=vault_ref_video.name,
            media_type=VaultItem.VIDEO,
            size=vault_ref_video.stat().st_size,
            source_path=str(vault_ref_video),
        )
        ool_file = create_test_file(path=str(ool_video), user=self.user_a)
        ool_photo = Photo.objects.create(
            image_hash="ool-video-hash",
            owner=self.user_a,
            main_file=ool_file,
            video=True,
            out_of_library=True,
            hidden=True,
            added_on=AT,
        )
        ool_photo.files.add(ool_file)

        scan_res = self.client.post("/api/windows/movies/scan/", format="json")
        self.assertEqual(scan_res.status_code, 200, scan_res.content)
        self.assertEqual(scan_res.json()["scanned"], 1)
        self.assertEqual(
            list(MovieItem.objects.filter(owner=self.admin).values_list("file_path", flat=True)),
            [str(normal_video)],
        )

        # Non-admin can read/stream non-private movie in configured root, never private stale rows.
        MovieLibraryConfig.objects.create(owner=self.user_a, root_path=str(movie_root))
        normal_item = MovieItem.objects.create(
            owner=self.user_a, file_path=str(normal_video), title="Normal"
        )
        stale_vault_ref = MovieItem.objects.create(
            owner=self.user_a, file_path=str(vault_ref_video), title="VaultRef"
        )
        stale_ool = MovieItem.objects.create(
            owner=self.user_a, file_path=str(ool_video), title="OOL"
        )
        stale_vault_dir = MovieItem.objects.create(
            owner=self.user_a, file_path=str(vault_dir_video), title="VaultDir"
        )

        self.client.force_authenticate(user=self.user_a)
        listing = self.client.get("/api/windows/movies/")
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertEqual([m["id"] for m in listing.json()["items"]], [normal_item.pk])

        stream_ok = self.client.get(
            f"/api/windows/movies/{normal_item.pk}/stream/",
            HTTP_RANGE="bytes=0-15",
        )
        try:
            self.assertEqual(stream_ok.status_code, 206)
            self.assertEqual(b"".join(stream_ok.streaming_content), b"0123456789ABCDEF")
        finally:
            stream_ok.close()

        for blocked_item in (stale_vault_ref, stale_ool, stale_vault_dir):
            with self.subTest(blocked=blocked_item.title):
                self.assertEqual(
                    self.client.get(f"/api/windows/movies/{blocked_item.pk}/").status_code,
                    404,
                )
                self.assertEqual(
                    self.client.get(f"/api/windows/movies/{blocked_item.pk}/stream/").status_code,
                    403,
                )

        # Direct scanner call with vault_root as root is refused.
        self.assertEqual(scanner.scan_movie_library(self.user_a)["scanned"], 1)
