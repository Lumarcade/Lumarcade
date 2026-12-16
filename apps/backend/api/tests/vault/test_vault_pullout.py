from __future__ import annotations

import datetime
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from api.tests.utils import create_test_user
from api.vault.models import VaultItem

PORT = 8001
PASSPHRASE = "correct horse battery"


@override_settings(PRIVATE_DOOR_PORT=PORT)
class VaultPulloutAndIsolationTest(APITestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client.force_authenticate(user=self.user)
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.media_root_patch = override_settings(MEDIA_ROOT=self.tempdir.name)
        self.media_root_patch.enable()
        self.addCleanup(self.media_root_patch.disable)

        self.item = VaultItem.objects.create(
            owner=self.user,
            name="holiday_clip.mp4",
            stored_name=uuid.uuid4(),
            media_type=VaultItem.VIDEO,
            size=1024,
        )
        self.other_item = VaultItem.objects.create(
            owner=self.user,
            name="secret_note.jpg",
            stored_name=uuid.uuid4(),
            media_type=VaultItem.PHOTO,
            size=512,
        )
        self.trashed_item = VaultItem.objects.create(
            owner=self.user,
            name="deleted_item.jpg",
            stored_name=uuid.uuid4(),
            media_type=VaultItem.PHOTO,
            size=256,
            trashed_at=datetime.datetime(2024, 5, 1, tzinfo=datetime.UTC),
        )
        self.foreign_item = VaultItem.objects.create(
            owner=self.other,
            name="foreign.jpg",
            stored_name=uuid.uuid4(),
            media_type=VaultItem.PHOTO,
            size=128,
        )

    def _unlock(self) -> str:
        res = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        res = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(res.status_code, 200, res.content)
        token = str(res.json()["token"])
        self.client.cookies["vault_grant"] = token
        return token

    def test_locked_names_and_pull_return_403(self) -> None:
        self.assertEqual(self.client.get("/api/vault/names/").status_code, 403)
        self.assertEqual(
            self.client.get(f"/api/vault/items/{self.item.pk}/pull/").status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/vault/names/", SERVER_PORT=str(PORT)).status_code, 403
        )

    def test_names_list_has_no_media_urls_and_filters_by_query(self) -> None:
        token = self._unlock()
        response = self.client.get(
            "/api/vault/names/",
            {"q": "holiday"},
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store, private")
        body = response.json()
        self.assertEqual(body["count"], 1)
        entry = body["results"][0]
        self.assertEqual(entry["name"], "holiday_clip.mp4")
        self.assertNotIn("thumb_url", entry)
        self.assertNotIn("file_url", entry)

    def test_pull_mints_single_no_store_file_url_without_thumb(self) -> None:
        token = self._unlock()
        from api.vault import storage

        item_file = storage.item_path(self.user.pk, self.item.stored_name)
        item_file.parent.mkdir(parents=True, exist_ok=True)
        item_file.write_bytes(b"mp4bytes")

        response = self.client.get(
            f"/api/vault/items/{self.item.pk}/pull/",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store, private")
        data = response.json()
        self.assertIsNone(data["thumb_url"])
        self.assertFalse(data["has_thumb"])
        self.assertIn("sig=", data["file_url"])

        stream_res = self.client.get(
            data["file_url"].removeprefix("/api").replace("/vault/", "/api/vault/", 1)
            if not data["file_url"].startswith("/api/")
            else data["file_url"],
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(stream_res.status_code, 200)
        self.assertIn("no-store", stream_res["Cache-Control"])

        foreign_res = self.client.get(
            f"/api/vault/items/{self.foreign_item.pk}/pull/",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(foreign_res.status_code, 404)

    def test_private_door_port_blocks_non_lan_and_tunnels(self) -> None:
        token = self._unlock()
        for kwargs in [
            {"REMOTE_ADDR": "8.8.8.8"},
            {"REMOTE_ADDR": "100.101.102.103"},
            {"REMOTE_ADDR": "127.0.0.1", "HTTP_CF_CONNECTING_IP": "1.2.3.4"},
            {"REMOTE_ADDR": "127.0.0.1", "HTTP_X_FORWARDED_FOR": "8.8.8.8"},
        ]:
            res = self.client.get(
                "/api/vault/names/",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
                **kwargs,
            )
            self.assertEqual(res.status_code, 403, kwargs)
            self.assertEqual(res.json()["errors"][0]["code"], "private_door_lan_only")

        lan_res = self.client.get(
            "/api/vault/names/",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
            REMOTE_ADDR="192.168.1.50",
        )
        self.assertEqual(lan_res.status_code, 200)
