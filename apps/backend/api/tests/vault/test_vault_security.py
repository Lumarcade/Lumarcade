"""The private space cannot leak into the ordinary library or another account.

Every request goes through the real URL resolver and permission checks, and the
vault is unlocked by POSTing its passphrase exactly as a client does.
"""

from __future__ import annotations

import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from api.models.photo import Photo
from api.models.user import User
from api.tests.utils import create_test_user
from api.vault import storage
from api.vault.models import VaultAlbum, VaultItem, VaultSpace
from api.vault.unlock import GRANT_TTL, digest, issue_grant

PASSPHRASE = "correct horse battery"


class VaultTestCase(APITestCase):
    def setUp(self) -> None:
        self.data_root = tempfile.mkdtemp(prefix="vault-test-")
        override = override_settings(BASE_DATA=self.data_root)
        override.enable()
        self.addCleanup(shutil.rmtree, self.data_root, ignore_errors=True)
        self.addCleanup(override.disable)
        self.user = create_test_user()
        self.other = create_test_user()

    def login(self, user: User | None = None) -> None:
        self.client.force_authenticate(user=user or self.user)

    def set_passphrase(self, passphrase: str = PASSPHRASE) -> None:
        self.login()
        response = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": passphrase},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)

    def unlock(self, user: User | None = None) -> str:
        self.login(user)
        response = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        return str(response.json()["token"])

    def create_album(self, token: str, title: str = "Private") -> int:
        response = self.client.post(
            "/api/vault/albums/",
            {"title": title},
            content_type="application/json",
            HTTP_X_VAULT_TOKEN=token,
        )
        self.assertEqual(response.status_code, 201, response.content)
        return int(response.json()["id"])

    def upload(self, token: str, album_id: int, name: str = "photo.jpg") -> int:
        upload = SimpleUploadedFile(name, b"\xff\xd8\xff" + b"x" * 32)
        response = self.client.post(
            f"/api/vault/albums/{album_id}/items/",
            {"file": upload},
            format="multipart",
            HTTP_X_VAULT_TOKEN=token,
        )
        self.assertEqual(response.status_code, 201, response.content)
        return int(response.json()["item"]["id"])


class VaultLockedTest(VaultTestCase):
    def test_status_is_locked_before_a_passphrase_exists(self) -> None:
        self.login()
        body = self.client.get("/api/vault/status/").json()
        self.assertEqual(body["has_passphrase"], False)
        self.assertEqual(body["unlocked"], False)

    def test_albums_are_refused_without_an_unlock_grant(self) -> None:
        self.set_passphrase()
        self.assertEqual(self.client.get("/api/vault/albums/").status_code, 403)

    def test_a_forged_grant_is_refused(self) -> None:
        self.set_passphrase()
        response = self.client.get("/api/vault/albums/", HTTP_X_VAULT_TOKEN="forged")
        self.assertEqual(response.status_code, 403)

    def test_locking_ends_the_grant(self) -> None:
        self.set_passphrase()
        token = self.unlock()
        self.assertEqual(
            self.client.post("/api/vault/lock/", HTTP_X_VAULT_TOKEN=token).status_code,
            204,
        )
        self.assertEqual(
            self.client.get("/api/vault/albums/", HTTP_X_VAULT_TOKEN=token).status_code,
            403,
        )

    def test_an_expired_grant_is_refused(self) -> None:
        self.set_passphrase()
        token = self.unlock()
        space = VaultSpace.objects.get(user=self.user)
        self.assertEqual(space.grant_hash, digest(token))
        space.grant_expires_at = timezone.now() - GRANT_TTL
        space.save(update_fields=["grant_expires_at"])
        self.assertEqual(
            self.client.get("/api/vault/albums/", HTTP_X_VAULT_TOKEN=token).status_code,
            403,
        )

    def test_a_wrong_passphrase_never_unlocks(self) -> None:
        self.set_passphrase()
        response = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": "wrong passphrase"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get("/api/vault/albums/").status_code, 403)

    def test_repeated_wrong_attempts_lock_the_account_out(self) -> None:
        self.set_passphrase()
        for _ in range(5):
            self.client.post(
                "/api/vault/unlock/",
                {"passphrase": "wrong passphrase"},
                content_type="application/json",
            )
        response = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["errors"][0]["code"], "vault_locked_out")

    def test_changing_the_passphrase_needs_the_current_one(self) -> None:
        self.set_passphrase()
        response = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": "another good passphrase"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertTrue(
            VaultSpace.objects.get(user=self.user).passphrase_matches(PASSPHRASE)
        )

    @override_settings(
        PASSWORD_HASHERS=["django.contrib.auth.hashers.PBKDF2PasswordHasher"]
    )
    def test_the_passphrase_is_stored_hashed(self) -> None:
        self.set_passphrase()
        space = VaultSpace.objects.get(user=self.user)
        self.assertNotIn(PASSPHRASE, space.passphrase_hash)
        self.assertTrue(space.passphrase_hash.startswith(("pbkdf2_", "argon2")))


class VaultIsolationTest(VaultTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.set_passphrase()
        self.token = self.unlock()
        self.album_id = self.create_album(self.token)
        self.item_id = self.upload(self.token, self.album_id)

    def test_another_account_cannot_read_the_albums(self) -> None:
        self.login(self.other)
        self.assertEqual(self.client.get("/api/vault/albums/").status_code, 403)
        # Even holding the owner's grant, another account gets nothing.
        self.assertEqual(
            self.client.get(
                "/api/vault/albums/", HTTP_X_VAULT_TOKEN=self.token
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                f"/api/vault/items/{self.item_id}/file/",
                HTTP_X_VAULT_TOKEN=self.token,
            ).status_code,
            403,
        )

    def test_an_unlocked_account_cannot_name_another_accounts_item(self) -> None:
        other_space = VaultSpace.objects.create(user=self.other)
        other_space.set_passphrase(PASSPHRASE)
        other_token = issue_grant(other_space)
        self.login(self.other)
        response = self.client.get(
            f"/api/vault/items/{self.item_id}/file/",
            HTTP_X_VAULT_TOKEN=other_token,
        )
        self.assertEqual(response.status_code, 404)
        # And their album list is their own, empty vault.
        albums = self.client.get("/api/vault/albums/", HTTP_X_VAULT_TOKEN=other_token)
        self.assertEqual(albums.json()["count"], 0)

    def test_vault_items_never_appear_as_library_photos(self) -> None:
        self.assertEqual(Photo.objects.count(), 0)
        self.assertEqual(VaultItem.objects.count(), 1)
        self.assertEqual(VaultAlbum.objects.count(), 1)

    def test_the_file_bytes_are_served_only_with_the_grant(self) -> None:
        response = self.client.get(
            f"/api/vault/items/{self.item_id}/file/", HTTP_X_VAULT_TOKEN=self.token
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b"".join(response.streaming_content)[:3], b"\xff\xd8\xff")
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(
            self.client.get(f"/api/vault/items/{self.item_id}/file/").status_code, 403
        )

    def test_a_range_request_is_honoured(self) -> None:
        response = self.client.get(
            f"/api/vault/items/{self.item_id}/file/",
            HTTP_X_VAULT_TOKEN=self.token,
            HTTP_RANGE="bytes=0-1",
        )
        self.assertEqual(response.status_code, 206)
        self.assertEqual(response["Content-Range"], "bytes 0-1/35")

    def test_the_album_lists_its_items(self) -> None:
        response = self.client.get(
            f"/api/vault/albums/{self.album_id}/items/", HTTP_X_VAULT_TOKEN=self.token
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["results"][0]["media_type"], "photo")

    def test_unlocking_again_ends_the_earlier_grant(self) -> None:
        second = self.unlock()
        self.assertNotEqual(second, self.token)
        self.assertEqual(
            self.client.get(
                "/api/vault/albums/", HTTP_X_VAULT_TOKEN=self.token
            ).status_code,
            403,
        )

    def test_deleting_the_owner_takes_the_files_with_it(self) -> None:
        item = VaultItem.objects.get(pk=self.item_id)
        path = storage.item_path(self.user.pk, item.stored_name)
        self.assertTrue(path.exists())
        with self.captureOnCommitCallbacks(execute=True):
            self.user.delete()
        self.assertFalse(path.exists())
        self.assertEqual(VaultItem.objects.count(), 0)

    def test_a_client_name_never_reaches_the_filesystem(self) -> None:
        response = self.client.post(
            f"/api/vault/albums/{self.album_id}/items/",
            {"file": SimpleUploadedFile("../../escape.jpg", b"jpegdata")},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        )
        self.assertEqual(response.status_code, 201, response.content)
        item = VaultItem.objects.get(pk=response.json()["item"]["id"])
        self.assertEqual(item.name, "escape.jpg")
        path = storage.item_path(self.user.pk, item.stored_name)
        self.assertNotIn("..", str(path))


class VaultGestureTest(VaultTestCase):
    def test_gesture_requires_grant_and_stores_hashed(self) -> None:
        self.set_passphrase()
        # Refused without unlock grant
        resp = self.client.post(
            "/api/vault/gesture/",
            {"gesture": [0, 1, 2, 5, 8]},
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 403)

        token = self.unlock()
        resp = self.client.post(
            "/api/vault/gesture/",
            {"gesture": [0, 1, 2, 5, 8], "default_unlock_method": "gesture"},
            content_type="application/json",
            HTTP_X_VAULT_TOKEN=token,
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertTrue(body["has_gesture"])
        self.assertTrue(body["gesture_enabled"])
        self.assertEqual(body["default_unlock_method"], "gesture")

        space = VaultSpace.objects.get(user=self.user)
        self.assertNotIn("0-1-2-5-8", space.gesture_hash)
        self.assertTrue(space.gesture_matches("0-1-2-5-8"))

        # Unlock with gesture
        unlock_resp = self.client.post(
            "/api/vault/unlock/",
            {"gesture": [0, 1, 2, 5, 8]},
            content_type="application/json",
        )
        self.assertEqual(unlock_resp.status_code, 200, unlock_resp.content)
        new_token = unlock_resp.json()["token"]
        self.assertTrue(unlock_resp.json()["unlocked"])

        # Wrong gesture is rejected with 403
        bad_resp = self.client.post(
            "/api/vault/unlock/",
            {"gesture": [0, 4, 8, 7]},
            content_type="application/json",
        )
        self.assertEqual(bad_resp.status_code, 403)
        self.assertEqual(bad_resp.json()["errors"][0]["code"], "vault_gesture_wrong")

        # Disable gesture resets default to passphrase and blocks gesture unlock
        disable_resp = self.client.post(
            "/api/vault/gesture/",
            {"enabled": False},
            content_type="application/json",
            HTTP_X_VAULT_TOKEN=new_token,
        )
        self.assertEqual(disable_resp.status_code, 200)
        self.assertFalse(disable_resp.json()["gesture_enabled"])
        self.assertEqual(disable_resp.json()["default_unlock_method"], "passphrase")

        blocked_resp = self.client.post(
            "/api/vault/unlock/",
            {"gesture": [0, 1, 2, 5, 8]},
            content_type="application/json",
        )
        self.assertEqual(blocked_resp.status_code, 403)
        self.assertEqual(
            blocked_resp.json()["errors"][0]["code"], "vault_gesture_disabled"
        )
