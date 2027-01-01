from __future__ import annotations

import datetime

from django.http import HttpResponse
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from api.tests.utils import create_test_photo, create_test_user
from api.vault.models import VaultSpace

PORT = 8001
PASSPHRASE = "correct horse battery"
DAY_ID = 20240501
AT = datetime.datetime(2024, 5, 1, 12, 0, tzinfo=datetime.UTC)


@override_settings(PRIVATE_DOOR_PORT=PORT)
class PrivateDoorTest(APITestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client.force_authenticate(user=self.user)
        self.library = create_test_photo(owner=self.user, exif_timestamp=AT)
        self.private = create_test_photo(
            owner=self.user,
            exif_timestamp=AT,
            out_of_library=True,
            hidden=True,
        )
        self.other_private = create_test_photo(
            owner=self.other,
            exif_timestamp=AT,
            out_of_library=True,
            hidden=True,
        )
        self.day_url = f"/api/days/{DAY_ID}/photos/"

    def private_get(
        self,
        url: str,
        data: dict[str, str] | None = None,
        content_type: str | None = None,
    ) -> HttpResponse:
        extra: dict[str, str] = {"SERVER_PORT": str(PORT)}
        if content_type is not None:
            extra["content_type"] = content_type
        return self.client.get(url, data, **extra)

    def private_post(
        self, url: str, data: dict[str, str], content_type: str
    ) -> HttpResponse:
        return self.client.post(
            url, data, content_type=content_type, SERVER_PORT=str(PORT)
        )

    def day_ids(self, response: HttpResponse) -> list[str]:
        self.assertEqual(response.status_code, 200, response.content)
        return [str(item["id"]) for item in response.json()["items"]]

    def set_passphrase(self) -> None:
        response = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)

    def unlock(self) -> str:
        response = self.private_post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            "application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        return str(response.json()["token"])

    def open_door(self) -> str:
        self.set_passphrase()
        token = self.unlock()
        self.client.cookies["vault_grant"] = token
        return token

    def test_the_library_port_still_hides_the_private_set(self) -> None:
        self.assertEqual(
            self.day_ids(self.client.get(self.day_url)), [str(self.library.pk)]
        )

    def test_the_private_port_needs_the_grant(self) -> None:
        self.set_passphrase()
        response = self.private_get("/api/days/")
        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.json()["errors"][0]["code"], "vault_locked")

    def test_the_private_port_shows_only_the_owners_private_set(self) -> None:
        self.open_door()
        self.assertEqual(
            self.day_ids(self.private_get(self.day_url)), [str(self.private.pk)]
        )

    def test_tag_cards_only_count_and_cover_private_photos(self) -> None:
        from api.models import Tag

        public = Tag.objects.create(owner=self.user, name="public only")
        public.photos.add(self.library)
        mixed = Tag.objects.create(owner=self.user, name="mixed")
        mixed.photos.add(self.library, self.private)
        library_response = self.client.get("/api/tags/")
        self.assertEqual(library_response.status_code, 200, library_response.content)
        self.assertEqual(
            {card["name"] for card in library_response.json()["results"]},
            {"mixed", "public only"},
        )
        self.open_door()
        response = self.private_get("/api/tags/")
        self.assertEqual(response.status_code, 200, response.content)
        cards = response.json()["results"]
        self.assertEqual([card["name"] for card in cards], ["mixed"])
        self.assertEqual(cards[0]["photo_count"], 1)
        self.assertEqual(
            [photo["image_hash"] for photo in cards[0]["cover_photos"]],
            [self.private.image_hash],
        )

    def test_windows_cleanup_and_similarity_do_not_cross_the_door(self):
        self.open_door()
        from api.models.duplicate import Duplicate

        group = Duplicate.objects.create(owner=self.library.owner)
        group.photos.add(self.library, self.private)
        response = self.private_get(f"/api/windows/smart-pick/?kind=duplicate&group={group.pk}")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.private_get("/api/windows/cleanup/?pool=blurry").status_code, 403)
        response = self.private_get("/api/windows/cleanup/")
        self.assertEqual(response.status_code, 403)
        for photo in (self.private, self.library):
            response = self.private_get(f"/api/windows/photos/{photo.image_hash}/similar/")
            self.assertEqual(response.status_code, 403)

        for url in (
            "/api/photos/ocr-drawer/",
            "/api/photos/video-date-repair/",
            "/api/windows/blind-box/",
            "/api/windows/year-compare/",
            "/api/windows/story/",
        ):
            with self.subTest(url=url):
                self.assertEqual(self.private_get(url).status_code, 403)

    def test_windows_face_rebuild_is_blocked_on_private_door(self):
        self.user.is_staff = True
        self.user.save(update_fields=["is_staff"])
        self.open_door()
        response = self.private_post(
            "/api/windows/faces/rebuild/", {}, "application/json"
        )
        self.assertEqual(response.status_code, 403)

    def test_a_document_is_the_lock_page_without_the_grant(self) -> None:
        self.set_passphrase()
        response = self.private_get("/")
        self.assertEqual(response.status_code, 200)
        body = response.content.decode()
        self.assertIn("私密相册", body)
        self.assertIn("解锁", body)
        self.assertIn('id="enter-btn"', body)
        self.assertIn("进入", body)

    def test_an_expired_grant_locks_the_door_again(self) -> None:
        self.open_door()
        space = VaultSpace.objects.get(user=self.user)
        space.grant_expires_at = timezone.now() - datetime.timedelta(minutes=1)
        space.save(update_fields=["grant_expires_at"])
        response = self.private_get("/api/days/")
        self.assertEqual(response.status_code, 403, response.content)

    def test_locking_clears_the_cookie(self) -> None:
        token = self.open_door()
        response = self.client.post("/api/vault/lock/", HTTP_X_VAULT_TOKEN=token)
        self.assertEqual(response.status_code, 204)
        morsel = self.client.cookies.get("vault_grant")
        self.assertTrue(morsel is None or morsel.value == "")
        response = self.private_get("/api/days/")
        self.assertEqual(response.status_code, 403, response.content)

    def test_the_unlock_response_sets_the_cookie(self) -> None:
        token = self.open_door()
        morsel = self.client.cookies.get("vault_grant")
        self.assertIsNotNone(morsel)
        assert morsel is not None
        self.assertEqual(morsel.value, token)
        self.assertTrue(morsel["httponly"])

    def test_assets_pass_without_the_grant(self) -> None:
        self.set_passphrase()
        response = self.private_get("/assets/missing.js")
        self.assertNotEqual(response.status_code, 403)
        self.assertNotIn("私密相册", response.content.decode())

    def test_the_lock_page_is_served_on_a_second_path_too(self) -> None:
        self.set_passphrase()
        response = self.private_get("/albums")
        self.assertEqual(response.status_code, 200)
        self.assertIn("私密相册", response.content.decode())

    def test_another_users_private_photo_stays_out(self) -> None:
        self.open_door()
        self.assertNotIn(
            str(self.other_private.pk), self.day_ids(self.private_get(self.day_url))
        )

    def test_the_private_index_carries_the_library_port(self) -> None:
        from django.http import HttpRequest

        from librephotos.urls import _door_meta

        request = HttpRequest()
        request.META["SERVER_PORT"] = str(PORT)
        with override_settings(PRIVATE_DOOR_PORT=PORT, LIBRARY_PORT=8000):
            html = _door_meta("<html><head></head><body></body></html>", request)
        self.assertIn('"lumarcade-private-door"', html)
        self.assertIn('"lumarcade-library-port" content="8000"', html)

    def hidden_day_ids(self, port: int | None) -> list[str]:
        if port is None:
            response = self.client.get("/api/days/", {"hidden": "true"})
        else:
            response = self.private_get("/api/days/", {"hidden": "true"})
        self.assertEqual(response.status_code, 200, response.content)
        return [str(day["id"]) for day in response.json()["results"]]

    def test_the_library_hidden_view_does_not_list_the_private_set(self) -> None:
        self.assertEqual(self.hidden_day_ids(None), [])

    def test_the_private_hidden_view_lists_the_private_set(self) -> None:
        self.open_door()
        self.assertEqual(self.hidden_day_ids(PORT), [str(DAY_ID)])

    def test_the_unlock_accepts_the_jwt_cookie_of_the_lock_page(self) -> None:
        self.set_passphrase()
        self.client.force_authenticate(user=None)
        self.client.cookies["jwt"] = str(RefreshToken.for_user(self.user).access_token)
        response = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["unlocked"], True)

    def select_all_deleted(self, server_port: str | None) -> None:
        payload = {
            "select_all": True,
            "query": {},
            "image_hashes": [],
            "excluded_hashes": [],
            "deleted": True,
        }
        extra: dict[str, str] = {}
        if server_port is not None:
            extra["SERVER_PORT"] = server_port
        response = self.client.post(
            "/api/photosedit/setdeleted/",
            payload,
            content_type="application/json",
            **extra,
        )
        self.assertEqual(response.status_code, 200, response.content)

    def test_select_all_on_the_private_door_touches_only_the_private_set(self) -> None:
        self.open_door()
        self.select_all_deleted(str(PORT))
        self.private.refresh_from_db()
        self.library.refresh_from_db()
        self.assertTrue(self.private.in_trashcan)
        self.assertFalse(self.library.in_trashcan)

    def test_select_all_on_the_library_port_touches_only_the_library(self) -> None:
        self.select_all_deleted(None)
        self.private.refresh_from_db()
        self.library.refresh_from_db()
        self.assertFalse(self.private.in_trashcan)
        self.assertTrue(self.library.in_trashcan)

    def test_private_port_blocks_gesture_config_when_locked_and_allows_gesture_unlock(
        self,
    ) -> None:
        token = self.open_door()
        cfg = self.client.post(
            "/api/vault/gesture/",
            {"gesture": [0, 1, 2, 5, 8], "default_unlock_method": "gesture"},
            content_type="application/json",
            SERVER_PORT=str(PORT),
            HTTP_X_VAULT_TOKEN=token,
        )
        self.assertEqual(cfg.status_code, 200, cfg.content)

        # Lock the vault
        self.client.post("/api/vault/lock/", HTTP_X_VAULT_TOKEN=token)
        self.client.cookies.pop("vault_grant", None)

        # /api/vault/gesture/ must be blocked with 403 on private port when locked
        blocked = self.private_post(
            "/api/vault/gesture/",
            {"enabled": False},
            "application/json",
        )
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["errors"][0]["code"], "vault_locked")

        # Lock page shows gesture mode for authenticated JWT user
        self.client.force_authenticate(user=None)
        self.client.cookies["jwt"] = str(
            RefreshToken.for_user(self.user).access_token
        )
        page = self.private_get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn("GESTURE_ENABLED = true", page.content.decode())

        # Gesture unlock on private port succeeds and sets grant cookie
        unlocked = self.client.post(
            "/api/vault/unlock/",
            {"gesture": [0, 1, 2, 5, 8]},
            content_type="application/json",
            SERVER_PORT=str(PORT),
        )
        self.assertEqual(unlocked.status_code, 200, unlocked.content)
        self.assertTrue(unlocked.json()["unlocked"])

    def test_private_door_responses_are_no_store(self) -> None:
        self.open_door()
        api_res = self.private_get("/api/days/")
        self.assertEqual(api_res.status_code, 200)
        self.assertIn("no-store", api_res["Cache-Control"])
        self.assertEqual(api_res["Pragma"], "no-cache")

        page_res = self.private_get("/")
        self.assertEqual(page_res.status_code, 200)
        self.assertIn("no-store", page_res["Cache-Control"])
        self.assertEqual(page_res["Pragma"], "no-cache")

    def test_1_9_0_endpoints_respect_private_door_and_out_of_library_scope(
        self,
    ) -> None:
        self.set_passphrase()
        # Locked private port blocks pick, color-label, stacks, hidden people & merge-suggestions
        for url in (
            "/api/stacks/",
            "/api/persons/merge-suggestions/",
        ):
            locked = self.private_get(url)
            self.assertEqual(locked.status_code, 403, url)
        for url, payload in (
            (
                "/api/photosedit/pick/",
                {"image_hashes": [self.private.image_hash], "pick": "picked"},
            ),
            (
                "/api/photosedit/color-label/",
                {"image_hashes": [self.private.image_hash], "color_label": "red"},
            ),
            (
                "/api/persons/hidden/",
                {"person_ids": [], "hidden": True},
            ),
        ):
            locked = self.private_post(url, payload, "application/json")
            self.assertEqual(locked.status_code, 403, url)

        # Library port cannot mutate out_of_library photo pick/color_label by hash
        lib_pick = self.client.post(
            "/api/photosedit/pick/",
            {"image_hashes": [self.private.image_hash], "pick": "picked"},
            content_type="application/json",
        )
        self.assertEqual(lib_pick.status_code, 200)
        self.assertEqual(lib_pick.json()["count"], 0)
        self.private.refresh_from_db()
        self.assertEqual(self.private.pick, "none")

        # Library port cannot stack an out_of_library photo
        lib_stack = self.client.post(
            "/api/stacks/manual/",
            {"photo_hashes": [self.library.image_hash, self.private.image_hash]},
            content_type="application/json",
        )
        self.assertEqual(lib_stack.status_code, 400)

        # Unlocked private port can pick & color-label private photo, not library photo
        token = self.unlock()
        self.client.cookies["vault_grant"] = token
        priv_pick = self.private_post(
            "/api/photosedit/pick/",
            {
                "image_hashes": [self.private.image_hash, self.library.image_hash],
                "pick": "picked",
            },
            "application/json",
        )
        self.assertEqual(priv_pick.status_code, 200, priv_pick.content)
        self.assertEqual(priv_pick.json()["updated_hashes"], [self.private.image_hash])
        self.private.refresh_from_db()
        self.library.refresh_from_db()
        self.assertEqual(self.private.pick, "picked")
        self.assertEqual(self.library.pick, "none")

        priv_color = self.private_post(
            "/api/photosedit/color-label/",
            {"image_hashes": [self.private.image_hash], "color_label": "blue"},
            "application/json",
        )
        self.assertEqual(priv_color.status_code, 200, priv_color.content)
        self.private.refresh_from_db()
        self.assertEqual(self.private.color_label, "blue")
