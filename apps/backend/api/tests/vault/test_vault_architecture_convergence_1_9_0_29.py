"""Comprehensive regression tests for 1.9.0.29 Batch 1 (vault architecture convergence).

All tests run on SQLite with mocks and zero real sidecar/network ports.

Covers:
1. Unified ``access_policy`` decision matrix across 8000/8001, anonymous/owner/other,
   normal/out_of_library/vault-linked/drifted photos, plus LAN & grant binding.
2. Idempotency and serialization of referencing imports (no duplicate ``VaultItem``).
3. Full lifecycle closed loop: library photo (with public flag & shares & duplicate)
   -> import to private -> 8000 zero leaks + 8002 similarity invalidation hook (and
   non-blocking failure resilience) -> private trash -> restore -> move out to library
   -> 8000 visible again with no orphan ``VaultItem`` and revoked share staying 404.
4. Backward-compatible split of ``api.views.vault`` into ``api.views.vault_views`` and
   re-export parity for ``api.vault.importing`` -> ``api.vault.lifecycle``.
"""

from __future__ import annotations

import datetime
import os
import tempfile
import threading
import time
from pathlib import Path
from unittest import mock

import requests
from django.test import RequestFactory, override_settings
from django.urls import resolve
from django.utils import timezone
from rest_framework.test import APITestCase

from api.models import AlbumUser, AlbumUserPhoto, Photo
from api.models.album_user_share import AlbumUserShare
from api.models.duplicate import Duplicate
from api.models.photo_share import PhotoShare
from api.tests.utils import create_test_file, create_test_photo, create_test_user
from api.vault import access_policy, importing, lifecycle, unlock
from api.vault.models import VaultAlbum, VaultItem, VaultSpace
from api.views import vault as vault_facade
from api.views import vault_views
from librephotos import windows_urls

PORT = 8001
PASSPHRASE = "correct horse battery"
DAY_ID = 20240501
AT = datetime.datetime(2024, 5, 1, 12, 0, tzinfo=datetime.UTC)


@override_settings(PRIVATE_DOOR_PORT=PORT)
class VaultArchitectureConvergenceTests(APITestCase):
    def setUp(self) -> None:
        self.data_tmp = tempfile.TemporaryDirectory(
            prefix="vault-conv-data-", ignore_cleanup_errors=True
        )
        self.lib_tmp = tempfile.TemporaryDirectory(
            prefix="vault-conv-lib-", ignore_cleanup_errors=True
        )
        self.addCleanup(self.data_tmp.cleanup)
        self.addCleanup(self.lib_tmp.cleanup)

        override = override_settings(BASE_DATA=self.data_tmp.name)
        override.enable()
        self.addCleanup(override.disable)

        self.owner = create_test_user(username="alice", scan_directory=self.lib_tmp.name)
        self.other = create_test_user(username="bob", scan_directory=self.lib_tmp.name)
        self.album = VaultAlbum.objects.create(owner=self.owner, title="Private")

    def _unlock(self, user=None) -> str:
        account = user or self.owner
        self.client.force_authenticate(user=account)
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
        token = str(res.json()["token"])
        self.client.cookies["vault_grant"] = token
        return token

    # ------------------------------------------------------------------
    # 1. Unified access_policy matrix
    # ------------------------------------------------------------------

    def test_access_policy_matrix_matches_http_across_ports_and_actors(self) -> None:
        lib_photo = create_test_photo(owner=self.owner, exif_timestamp=AT)
        ool_photo = create_test_photo(
            owner=self.owner, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        vault_photo = create_test_photo(
            owner=self.owner, exif_timestamp=AT, out_of_library=True, hidden=True
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.owner,
            name="linked.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=vault_photo,
            source_path=vault_photo.main_file.path,
        )
        # Drifted record: VaultItem still points to a photo whose out_of_library was flipped off.
        drifted_photo = create_test_photo(
            owner=self.owner, exif_timestamp=AT, out_of_library=False, hidden=False
        )
        VaultItem.objects.create(
            album=self.album,
            owner=self.owner,
            name="drifted.jpg",
            media_type=VaultItem.PHOTO,
            size=10,
            photo=drifted_photo,
            source_path=drifted_photo.main_file.path,
        )

        # Direct policy assertions for classification & queryset scoping.
        self.assertFalse(access_policy.is_photo_private(lib_photo))
        for p in (ool_photo, vault_photo, drifted_photo):
            self.assertTrue(access_policy.is_photo_private(p))

        lib_ids = set(
            access_policy.exclude_private_photos(Photo.objects.all()).values_list(
                "pk", flat=True
            )
        )
        self.assertEqual(lib_ids, {lib_photo.pk})

        priv_ids_with_linked = set(
            access_policy.scope_photos_for_door(
                Photo.objects.all(),
                private_door=True,
                include_vault_linked_in_private=True,
            ).values_list("pk", flat=True)
        )
        self.assertEqual(
            priv_ids_with_linked, {ool_photo.pk, vault_photo.pk, drifted_photo.pk}
        )

        # Unlock owner's private door for 8001 requests.
        owner_token = self._unlock(self.owner)

        matrix = [
            (lib_photo, False),
            (ool_photo, True),
            (vault_photo, True),
            (drifted_photo, True),
        ]
        for photo, is_priv in matrix:
            for private_door in (False, True):
                expected_in_door = is_priv if private_door else not is_priv
                self.assertEqual(
                    access_policy.photo_allowed_in_door(
                        photo, private_door=private_door
                    ),
                    expected_in_door,
                )
                for actor_name, actor in (
                    ("anon", None),
                    ("owner", self.owner),
                    ("other", self.other),
                ):
                    with self.subTest(
                        photo=photo.image_hash,
                        port=PORT if private_door else 8000,
                        actor=actor_name,
                    ):
                        expected_media_ok = (
                            (not is_priv and actor is self.owner)
                            if not private_door
                            else (is_priv and actor is self.owner)
                        )
                        self.assertEqual(
                            access_policy.can_access_photo_media(
                                photo, actor, private_door=private_door
                            ),
                            expected_media_ok,
                        )
                        # Compare evaluate_media_door_access contract
                        door_eval = access_policy.evaluate_media_door_access(
                            photo, actor, private_door=private_door
                        )
                        if private_door:
                            self.assertIs(door_eval, expected_media_ok)
                        elif is_priv:
                            self.assertIs(door_eval, False)
                        else:
                            self.assertIsNone(door_eval)

                        # Cross-check live HTTP endpoints.
                        client = self.client_class()
                        extra = {"SERVER_PORT": str(PORT if private_door else 8000)}
                        if actor is not None:
                            client.force_authenticate(user=actor)
                        if private_door and actor is self.owner:
                            extra["HTTP_X_VAULT_TOKEN"] = owner_token
                        elif private_door and actor is self.other:
                            # Even carrying owner's grant must be rejected for another account.
                            extra["HTTP_X_VAULT_TOKEN"] = owner_token

                        detail_res = client.get(
                            f"/api/photos/{photo.image_hash}/", **extra
                        )
                        media_res = client.get(
                            f"/media/photos/{photo.image_hash}", **extra
                        )
                        thumb_res = client.get(
                            f"/media/square_thumbnails/{photo.image_hash}.webp", **extra
                        )
                        if private_door and actor is not self.owner:
                            for res in (detail_res, media_res, thumb_res):
                                self.assertEqual(res.status_code, 403)
                        elif expected_media_ok:
                            # Drifted photo (out_of_library=False) stays excluded from PhotoViewSet
                            # (which scopes by out_of_library=True on 8001), while media serves it.
                            if not (private_door and photo.pk == drifted_photo.pk):
                                self.assertEqual(detail_res.status_code, 200)
                            self.assertIn(media_res.status_code, (200, 206))
                        else:
                            self.assertIn(detail_res.status_code, (401, 403, 404))
                            self.assertIn(media_res.status_code, (401, 403, 404))
                            self.assertIn(thumb_res.status_code, (401, 403, 404))

    def test_access_policy_lan_and_grant_binding(self) -> None:
        rf = RequestFactory()
        self.assertTrue(access_policy.is_lan_ip("127.0.0.1"))
        self.assertTrue(access_policy.is_lan_ip("192.168.1.25"))
        self.assertFalse(access_policy.is_lan_ip("100.64.0.1"))
        self.assertFalse(access_policy.is_lan_ip("8.8.8.8"))

        self.assertTrue(
            access_policy.is_lan_only_request(rf.get("/", REMOTE_ADDR="192.168.1.10"))
        )
        self.assertFalse(
            access_policy.is_lan_only_request(
                rf.get("/", REMOTE_ADDR="127.0.0.1", HTTP_CF_CONNECTING_IP="1.2.3.4")
            )
        )
        self.assertFalse(
            access_policy.is_lan_only_request(
                rf.get("/", REMOTE_ADDR="127.0.0.1", HTTP_X_FORWARDED_FOR="100.64.1.2")
            )
        )

        space = unlock.space_for(self.owner)
        space.set_passphrase(PASSPHRASE)
        token = unlock.issue_grant(space)
        self.assertTrue(access_policy.is_vault_grant_valid(token, user=self.owner))
        self.assertFalse(access_policy.is_vault_grant_valid(token, user=self.other))
        self.assertFalse(access_policy.is_vault_grant_valid("", user=self.owner))
        self.assertFalse(access_policy.is_vault_grant_valid("invalid", user=self.owner))

        space.grant_expires_at = timezone.now() - datetime.timedelta(seconds=5)
        space.save(update_fields=["grant_expires_at"])
        self.assertFalse(access_policy.is_vault_grant_valid(token, user=self.owner))

    # ------------------------------------------------------------------
    # 2. Referencing import idempotency & concurrency protection
    # ------------------------------------------------------------------

    def test_referencing_import_is_idempotent_and_deduplicates_source_path(self) -> None:
        photo = create_test_photo(owner=self.owner, exif_timestamp=AT)

        # Duplicate photo objects in a single batch produce strictly 1 VaultItem.
        first = lifecycle.import_photos(self.owner, self.album, [photo, photo])
        self.assertEqual(first["imported"], 1)
        self.assertEqual(first["skipped"], [photo.image_hash])
        self.assertEqual(VaultItem.objects.filter(owner=self.owner).count(), 1)

        # Repeated import skips it cleanly.
        second = importing.import_photos(self.owner, self.album, [photo])
        self.assertEqual(second["imported"], 0)
        self.assertEqual(second["skipped"], [photo.image_hash])
        self.assertEqual(VaultItem.objects.filter(owner=self.owner).count(), 1)

        # A distinct Photo row & File row referencing the same file via a non-normalized path is also skipped.
        orig_path = Path(photo.main_file.path)
        alias_path = f"{orig_path.parent}{os.sep}.{os.sep}{orig_path.name}"
        self.assertNotEqual(alias_path, photo.main_file.path)
        same_path_file = create_test_file(
            path=alias_path, user=self.owner
        )
        same_path_photo = create_test_photo(
            owner=self.owner, exif_timestamp=AT, main_file=same_path_file
        )
        third = lifecycle.import_photos(self.owner, self.album, [same_path_photo])
        self.assertEqual(third["imported"], 0)
        self.assertEqual(third["skipped"], [same_path_photo.image_hash])
        self.assertEqual(VaultItem.objects.filter(owner=self.owner).count(), 1)

    def test_owner_import_lock_serializes_concurrent_imports_and_prevents_race(
        self,
    ) -> None:
        # 1) Verify per-owner lock mutual exclusion across threads.
        owner_lock = lifecycle.owner_import_lock(self.owner.pk)
        self.assertIs(owner_lock, lifecycle.owner_import_lock(self.owner.pk))
        self.assertIsNot(owner_lock, lifecycle.owner_import_lock(self.other.pk))

        barrier = threading.Barrier(2)
        active = 0
        max_active = 0
        state_guard = threading.Lock()
        errors: list[Exception] = []

        def worker() -> None:
            nonlocal active, max_active
            try:
                barrier.wait()
                with lifecycle.owner_import_lock(self.owner.pk):
                    with state_guard:
                        active += 1
                        max_active = max(max_active, active)
                    time.sleep(0.03)
                    with state_guard:
                        active -= 1
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        self.assertEqual(errors, [])
        self.assertEqual(max_active, 1)

        # 2) Simulate race interleaving right before the atomic check inside import_photos:
        # a competing VaultItem lands first, and the second importer must see it and skip.
        photo = create_test_photo(owner=self.owner, exif_timestamp=AT)
        real_space_for = unlock.space_for
        injected = False

        def racing_space_for(user):
            nonlocal injected
            if not injected:
                injected = True
                VaultItem.objects.create(
                    album=self.album,
                    owner=self.owner,
                    name="raced.jpg",
                    media_type=VaultItem.PHOTO,
                    size=10,
                    photo=photo,
                    source_path=photo.main_file.path,
                )
            return real_space_for(user)

        with mock.patch.object(lifecycle.unlock, "space_for", side_effect=racing_space_for):
            res = lifecycle.import_photos(self.owner, self.album, [photo])
        self.assertEqual(res["imported"], 0)
        self.assertEqual(res["skipped"], [photo.image_hash])
        self.assertEqual(VaultItem.objects.filter(photo=photo).count(), 1)

    # ------------------------------------------------------------------
    # 3. Full lifecycle closed loop + 8002 invalidation hook
    # ------------------------------------------------------------------

    def test_full_lifecycle_closed_loop_with_similarity_invalidation(self) -> None:
        token = self._unlock(self.owner)
        normal_peer = create_test_photo(owner=self.owner, exif_timestamp=AT)
        target = create_test_photo(owner=self.owner, exif_timestamp=AT, public=True)
        share = PhotoShare.objects.create(photo=target, enabled=True)
        old_slug = share.slug
        self.assertTrue(old_slug)

        shared_album = AlbumUser.objects.create(owner=self.owner, title="Public")
        AlbumUserPhoto.objects.create(
            albumuser=shared_album, photo=target, added_by=self.owner
        )
        AlbumUserPhoto.objects.create(
            albumuser=shared_album, photo=normal_peer, added_by=self.owner
        )
        album_share = AlbumUserShare.objects.create(album=shared_album, enabled=True)

        dup = Duplicate.objects.create(
            owner=self.owner,
            duplicate_type=Duplicate.DuplicateType.EXACT_COPY,
            review_status=Duplicate.ReviewStatus.RESOLVED,
            kept_photo=target,
        )
        dup.photos.add(target, normal_peer)

        # Before move: visible on 8000.
        self.assertEqual(
            self.client.get(
                f"/api/photos/{target.image_hash}/", SERVER_PORT="8000"
            ).status_code,
            200,
        )

        # Move into private: triggers 8002 invalidation hook & closes all exposure.
        with (
            override_settings(SIMILARITY_INDEX_INVALIDATION_ENABLED=True),
            mock.patch("api.search.similarity.sidecars.delete") as del_mock,
            mock.patch("api.vault.thumbnails.enqueue_for_item"),
        ):
            imp = self.client.post(
                "/api/vault/import/",
                {"album_id": self.album.pk, "image_hashes": [target.image_hash]},
                format="json",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            )
        self.assertEqual(imp.status_code, 200, imp.content)
        self.assertEqual(imp.json()["imported"], 1)
        del_mock.assert_called_once()
        call_args, call_kwargs = del_mock.call_args
        self.assertEqual(call_args[:2], ("image_similarity", "/build/"))
        self.assertEqual(call_kwargs["json"], {"user_id": self.owner.pk})

        target.refresh_from_db()
        share.refresh_from_db()
        self.assertTrue(target.out_of_library)
        self.assertTrue(target.hidden)
        self.assertFalse(target.public)
        self.assertFalse(share.enabled)
        self.assertIsNone(share.slug)

        # Zero leaks across every 8000 endpoint.
        day_ids = {
            str(i["id"])
            for i in self.client.get(
                f"/api/days/{DAY_ID}/photos/", SERVER_PORT="8000"
            ).json()["items"]
        }
        self.assertNotIn(str(target.pk), day_ids)
        self.assertIn(str(normal_peer.pk), day_ids)

        listed_hashes = {
            r["image_hash"]
            for r in self.client.get("/api/photos/", SERVER_PORT="8000").json()[
                "results"
            ]
        }
        self.assertNotIn(target.image_hash, listed_hashes)

        for url in (
            f"/api/photos/{target.image_hash}/",
            f"/media/photos/{target.image_hash}",
            f"/media/square_thumbnails/{target.image_hash}.webp",
        ):
            self.assertIn(
                self.client.get(url, SERVER_PORT="8000").status_code, (403, 404), url
            )

        anon = self.client_class()
        self.assertEqual(
            anon.get(
                f"/api/public/photo/{old_slug}/", SERVER_PORT="8000"
            ).status_code,
            404,
        )
        self.assertEqual(
            anon.get(
                f"/api/public/photo/{old_slug}/media/thumbnail/", SERVER_PORT="8000"
            ).status_code,
            404,
        )
        share_list = self.client.get("/api/photo/share/list/", SERVER_PORT="8000")
        self.assertEqual(share_list.json()["results"], [])

        album_pub = anon.get(
            f"/api/public/albums/s/{album_share.slug}/", SERVER_PORT="8000"
        )
        self.assertEqual(album_pub.status_code, 200)
        album_hashes = {
            item["image_hash"]
            for g in album_pub.json()["results"]["grouped_photos"]
            for item in g["items"]
        }
        self.assertEqual(album_hashes, {normal_peer.image_hash})

        exists_res = self.client.get(
            f"/api/exists/{target.image_hash}/", SERVER_PORT="8000"
        )
        self.assertEqual(exists_res.json(), {"exists": False, "photo_id": None})

        dups_res = self.client.get("/api/duplicates/", SERVER_PORT="8000")
        self.assertEqual(dups_res.json()["results"], [])

        # Private trash -> restore from trash.
        item = VaultItem.objects.get(photo=target)
        trash_res = self.client.post(
            "/api/vault/items/trash/",
            {"item_ids": [item.pk], "trashed": True},
            format="json",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(trash_res.status_code, 200)
        self.assertEqual(trash_res.json()["updated"], 1)
        self.assertEqual(
            self.client.get(
                "/api/vault/items/",
                HTTP_X_VAULT_TOKEN=token,
                SERVER_PORT=str(PORT),
            ).json()["results"],
            [],
        )
        trashed_list = self.client.get(
            "/api/vault/items/?trashed=1",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        ).json()["results"]
        self.assertEqual([r["id"] for r in trashed_list], [item.pk])

        untrash_res = self.client.post(
            "/api/vault/items/trash/",
            {"item_ids": [item.pk], "trashed": False},
            format="json",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(untrash_res.json()["updated"], 1)
        active_list = self.client.get(
            "/api/vault/items/",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        ).json()["results"]
        self.assertEqual([r["id"] for r in active_list], [item.pk])

        # Move back out to ordinary library.
        move_out = self.client.post(
            "/api/vault/items/move-out/",
            {"item_ids": [item.pk]},
            format="json",
            HTTP_X_VAULT_TOKEN=token,
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(move_out.status_code, 200, move_out.content)
        self.assertEqual(move_out.json(), {"moved": 1, "failed": [], "failed_count": 0})
        self.assertFalse(VaultItem.objects.filter(photo=target).exists())

        target.refresh_from_db()
        self.assertFalse(target.out_of_library)
        self.assertFalse(target.hidden)
        self.assertFalse(target.public)

        # Visible again on 8000, while revoked share stays 404.
        self.assertEqual(
            self.client.get(
                f"/api/photos/{target.image_hash}/", SERVER_PORT="8000"
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(
                f"/api/exists/{target.image_hash}/", SERVER_PORT="8000"
            ).json(),
            {"exists": True, "photo_id": str(target.pk)},
        )
        self.assertEqual(
            anon.get(
                f"/api/public/photo/{old_slug}/", SERVER_PORT="8000"
            ).status_code,
            404,
        )

    def test_similarity_invalidation_failure_does_not_block_import(self) -> None:
        p1 = create_test_photo(owner=self.owner, exif_timestamp=AT)
        p2 = create_test_photo(owner=self.owner, exif_timestamp=AT)

        with (
            override_settings(SIMILARITY_INDEX_INVALIDATION_ENABLED=True),
            mock.patch(
                "api.search.similarity.sidecars.delete",
                side_effect=requests.ConnectionError("8002 down"),
            ),
            mock.patch("api.vault.thumbnails.enqueue_for_item"),
            self.assertLogs("api.search.similarity", level="WARNING"),
        ):
            r1 = lifecycle.import_photos(self.owner, self.album, [p1])
        self.assertEqual(r1["imported"], 1)
        self.assertTrue(VaultItem.objects.filter(photo=p1).exists())

        with (
            override_settings(SIMILARITY_INDEX_INVALIDATION_ENABLED=True),
            mock.patch(
                "api.search.similarity.forget_similarity_index",
                side_effect=RuntimeError("unexpected crash"),
            ),
            mock.patch("api.vault.thumbnails.enqueue_for_item"),
            self.assertLogs("api.vault.lifecycle", level="WARNING"),
        ):
            r2 = lifecycle.import_photos(self.owner, self.album, [p2])
        self.assertEqual(r2["imported"], 1)
        self.assertTrue(VaultItem.objects.filter(photo=p2).exists())

    # ------------------------------------------------------------------
    # 4. Split & re-export compatibility assertions
    # ------------------------------------------------------------------

    def test_vault_views_split_and_importing_facade_compatibility(self) -> None:
        self.assertIs(importing.import_photos, lifecycle.import_photos)
        self.assertIs(importing._main_path, lifecycle._main_path)

        for name in vault_views.__all__:
            with self.subTest(symbol=name):
                self.assertTrue(hasattr(vault_facade, name), f"missing {name}")
                self.assertIs(getattr(vault_facade, name), getattr(vault_views, name))

        for route in windows_urls.PRIVATE_SPACE:
            url = (
                str(route.pattern)
                .replace("<int:album_id>", "1")
                .replace("<int:item_id>", "1")
                .replace("<str:job_id>", "sample")
            )
            match = resolve("/" + url)
            self.assertIs(match.func, route.callback)
