"""The private space's media: thumbnails, signed addresses, deleting.

The grid used to download each item whole before it showed anything. Now an
upload makes a still, the item's payload carries signed addresses for the still
and the file, and <img>/<video> load them without a header while the file view
still answers byte ranges. Deleting removes the bytes as well as the rows.
"""

from __future__ import annotations

import io

from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from api.tests.vault.test_vault_security import VaultTestCase
from api.vault import media, storage, thumbnails as vault_thumbnails
from api.vault.models import VaultItem


def real_image(name: str = "photo.jpg") -> SimpleUploadedFile:
    buffer = io.BytesIO()
    Image.new("RGB", (96, 64), (200, 30, 40)).save(buffer, "JPEG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/jpeg")


class VaultMediaTestCase(VaultTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.set_passphrase()
        self.token = self.unlock()
        self.album_id = self.create_album(self.token)
        response = self.client.post(
            f"/api/vault/albums/{self.album_id}/items/",
            {"file": real_image()},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.item_id = int(response.json()["item"]["id"])
        row = VaultItem.objects.get(pk=self.item_id)
        vault_thumbnails.make(
            row, str(storage.item_path(row.owner_id, row.stored_name))
        )
        listed = self.client.get(
            f"/api/vault/albums/{self.album_id}/items/",
            HTTP_X_VAULT_TOKEN=self.token,
        )
        self.assertEqual(listed.status_code, 200, listed.content)
        self.item = next(
            entry
            for entry in listed.json()["results"]
            if int(entry["id"]) == self.item_id
        )


class VaultThumbnailTest(VaultMediaTestCase):
    def test_the_still_comes_back_to_a_request_with_no_credentials_at_all(self) -> None:
        """A browser's <img> sends neither Authorization nor the grant (1.6.0.30).

        The view used to be IsAuthenticated, so every still answered 401 for
        the one kind of request it exists for; the signed address is the
        authorisation.
        """
        self.client.force_authenticate(user=None)
        response = self.client.get(str(self.item["thumb_url"]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/jpeg")

    def test_an_unsigned_address_from_an_anonymous_request_is_refused(self) -> None:
        self.client.force_authenticate(user=None)
        response = self.client.get(f"/api/vault/items/{self.item_id}/thumb/")
        # No session either: the grant check is the first thing to answer.
        self.assertEqual(response.status_code, 401)

    def test_a_tampered_address_from_an_anonymous_request_is_refused(self) -> None:
        self.client.force_authenticate(user=None)
        url = str(self.item["thumb_url"])
        response = self.client.get(url[:-4] + "AAAA")
        self.assertEqual(response.status_code, 403)

    def test_the_list_still_needs_a_session(self) -> None:
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/vault/items/")
        self.assertEqual(response.status_code, 401)

    def test_an_upload_makes_a_still_beside_the_item(self) -> None:
        self.assertTrue(self.item["has_thumb"])
        self.assertIsNotNone(self.item["thumb_url"])
        row = VaultItem.objects.get(pk=self.item_id)
        path = storage.thumb_path(row.owner_id, row.stored_name)
        self.assertTrue(path.exists())
        with Image.open(path) as still:
            self.assertEqual(still.format, "JPEG")
            self.assertLessEqual(max(still.size), 512)

    def test_a_file_nothing_can_read_keeps_no_still(self) -> None:
        """An upload of a broken file still succeeds; its tile shows a placeholder."""
        response = self.client.post(
            f"/api/vault/albums/{self.album_id}/items/",
            {"file": SimpleUploadedFile("broken.jpg", b"\xff\xd8\xff" + b"x" * 32)},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertFalse(response.json()["item"]["has_thumb"])
        self.assertIsNone(response.json()["item"]["thumb_url"])

    def test_the_still_comes_back_as_an_image_without_the_grant_header(self) -> None:
        response = self.client.get(str(self.item["thumb_url"]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/jpeg")
        self.assertGreater(len(b"".join(response.streaming_content)), 100)


class VaultSignedMediaTest(VaultMediaTestCase):
    def test_the_file_streams_on_a_signed_address_without_the_grant_header(
        self,
    ) -> None:
        response = self.client.get(str(self.item["file_url"]))
        self.assertEqual(response.status_code, 200)
        self.assertGreater(len(b"".join(response.streaming_content)), 10)

    def test_a_signed_address_answers_byte_ranges(self) -> None:
        """What makes a video seekable instead of a whole download."""
        response = self.client.get(str(self.item["file_url"]), HTTP_RANGE="bytes=0-9")
        self.assertEqual(response.status_code, 206)
        self.assertEqual(len(b"".join(response.streaming_content)), 10)
        self.assertIn("bytes 0-9/", response["Content-Range"])

    def test_a_still_signature_does_not_open_the_file(self) -> None:
        url = str(self.item["thumb_url"]).replace("/thumb/", "/file/")
        self.assertEqual(self.client.get(url).status_code, 403)

    def test_a_file_signature_does_not_open_the_still(self) -> None:
        url = str(self.item["file_url"]).replace("/file/", "/thumb/")
        self.assertEqual(self.client.get(url).status_code, 403)

    def test_a_tampered_signature_is_refused(self) -> None:
        url = str(self.item["file_url"]) + "x"
        self.assertEqual(self.client.get(url).status_code, 403)

    def test_an_expired_signature_is_refused(self) -> None:
        from django.test import override_settings

        with override_settings():
            original = media.MAX_AGE_SECONDS
            media.MAX_AGE_SECONDS = -1
            try:
                response = self.client.get(str(self.item["file_url"]))
            finally:
                media.MAX_AGE_SECONDS = original
        self.assertEqual(response.status_code, 403)

    def test_another_account_cannot_use_the_signed_address(self) -> None:
        self.login(self.other)
        self.assertEqual(self.client.get(str(self.item["file_url"])).status_code, 403)

    def test_a_signed_address_for_one_item_does_not_open_another(self) -> None:
        other = self.client.post(
            f"/api/vault/albums/{self.album_id}/items/",
            {"file": real_image("second.jpg")},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        ).json()["item"]
        url = str(self.item["file_url"]).replace(
            f"/items/{self.item_id}/", f"/items/{other['id']}/"
        )
        self.assertEqual(self.client.get(url).status_code, 403)


class VaultDeleteTest(VaultMediaTestCase):
    def test_deleting_an_item_removes_its_file_and_still(self) -> None:
        row = VaultItem.objects.get(pk=self.item_id)
        file_path = storage.item_path(row.owner_id, row.stored_name)
        thumb_path = storage.thumb_path(row.owner_id, row.stored_name)
        self.assertTrue(file_path.exists())
        self.assertTrue(thumb_path.exists())

        response = self.client.delete(
            f"/api/vault/items/{self.item_id}/", HTTP_X_VAULT_TOKEN=self.token
        )

        self.assertEqual(response.status_code, 204)
        self.assertFalse(VaultItem.objects.filter(pk=self.item_id).exists())
        self.assertFalse(file_path.exists())
        self.assertFalse(thumb_path.exists())

    def test_deleting_an_album_removes_every_item_it_held(self) -> None:
        second = self.client.post(
            f"/api/vault/albums/{self.album_id}/items/",
            {"file": real_image("second.jpg")},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        ).json()["item"]
        paths = [
            storage.item_path(
                VaultItem.objects.get(pk=pk).owner_id,
                VaultItem.objects.get(pk=pk).stored_name,
            )
            for pk in (self.item_id, int(second["id"]))
        ]

        response = self.client.delete(
            f"/api/vault/albums/{self.album_id}/", HTTP_X_VAULT_TOKEN=self.token
        )

        self.assertEqual(response.status_code, 204)
        self.assertFalse(VaultItem.objects.exists())
        for path in paths:
            self.assertFalse(path.exists())

    def test_deleting_needs_the_grant_not_a_signed_address(self) -> None:
        response = self.client.delete(str(self.item["file_url"]))
        self.assertIn(response.status_code, (403, 405))
        self.assertTrue(VaultItem.objects.filter(pk=self.item_id).exists())

    def test_another_account_cannot_delete_an_item(self) -> None:
        self.login(self.other)
        response = self.client.delete(
            f"/api/vault/items/{self.item_id}/", HTTP_X_VAULT_TOKEN=self.token
        )
        self.assertEqual(response.status_code, 403)
        self.assertTrue(VaultItem.objects.filter(pk=self.item_id).exists())


class VaultAllItemsTest(VaultMediaTestCase):
    def test_it_lists_the_items_of_every_album(self) -> None:
        other_album = self.create_album(self.token, "Elsewhere")
        self.client.post(
            f"/api/vault/albums/{other_album}/items/",
            {"file": real_image("elsewhere.jpg")},
            format="multipart",
            HTTP_X_VAULT_TOKEN=self.token,
        )

        response = self.client.get("/api/vault/items/", HTTP_X_VAULT_TOKEN=self.token)

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["count"], 2)
        self.assertEqual(
            {item["album_id"] for item in body["results"]},
            {self.album_id, other_album},
        )

    def test_another_account_does_not_see_them(self) -> None:
        self.login(self.other)
        response = self.client.get("/api/vault/items/", HTTP_X_VAULT_TOKEN=self.token)
        self.assertEqual(response.status_code, 403)

    def test_it_pages(self) -> None:
        for index in range(2):
            self.client.post(
                f"/api/vault/albums/{self.album_id}/items/",
                {"file": real_image(f"page-{index}.jpg")},
                format="multipart",
                HTTP_X_VAULT_TOKEN=self.token,
            )

        body = self.client.get(
            "/api/vault/items/", {"page_size": 2}, HTTP_X_VAULT_TOKEN=self.token
        ).json()

        self.assertEqual(body["count"], 3)
        self.assertEqual(len(body["results"]), 2)
        self.assertIsNotNone(body["next"])
