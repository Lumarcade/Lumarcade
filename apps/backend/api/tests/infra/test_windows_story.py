from datetime import UTC, datetime

from django.test import TestCase
from django.urls import resolve
from rest_framework.test import APIClient

from api.models.album_user import AlbumUser
from api.tests.utils import create_test_album_auto, create_test_photo, create_test_user
from api.views.windows_story import WindowsStoryView


class StoryTest(TestCase):
    url = "/api/windows/story/"

    def setUp(self):
        self.user = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def post(self, **data):
        return self.client.post(self.url, data, format="json")

    def test_contract(self):
        self.assertIs(resolve(self.url).func.view_class, WindowsStoryView)
        for data in (
            {},
            {"image_hashes": []},
            {"album_id": -1},
            {"image_hashes": [], "album_id": 1},
        ):
            self.assertEqual(self.post(**data).status_code, 400)
        self.assertEqual(self.post(image_hashes=["x"] * 61).status_code, 413)

    def test_private_door(self):
        with self.settings(PRIVATE_DOOR_PORT=8001):
            normal = create_test_photo(owner=self.user)
            private = create_test_photo(
                owner=self.user, out_of_library=True, hidden=True
            )

            create_test_album_auto(self.user).photos.add(
                normal, create_test_photo(owner=self.user)
            )
            self.assertEqual(len(self.client.get(self.url).json()), 1)

            def request():
                return self.client.post(
                    self.url,
                    {"image_hashes": [normal.image_hash, private.image_hash]},
                    format="json",
                    SERVER_PORT="8001",
                )

            self.assertEqual(request().status_code, 403)
            credentials = {"passphrase": "story test private door"}
            self.client.post("/api/vault/passphrase/", credentials, format="json")
            grant = self.client.post(
                "/api/vault/unlock/", credentials, format="json", SERVER_PORT="8001"
            )
            self.client.cookies["vault_grant"] = grant.json()["token"]
            self.assertEqual(request().json()["days"], [])

            self.assertEqual(self.client.get(self.url, SERVER_PORT="8001").json(), [])

    def test_recaps(self):
        self.assertEqual(self.client.get(self.url).json(), [])
        other = create_test_user()
        create_test_album_auto(other).photos.add(
            *[create_test_photo(owner=other) for _ in range(2)]
        )
        expected = {}
        for _ in range(2):
            hidden = create_test_photo(owner=self.user, hidden=True)
            event = create_test_album_auto(self.user, cover_photo=hidden)
            pair = [create_test_photo(owner=self.user) for _ in range(2)]
            event.photos.add(
                *pair,
                hidden,
                create_test_photo(owner=self.user, in_trashcan=True),
                create_test_photo(owner=self.user, out_of_library=True),
            )
            expected[event.pk] = {p.image_hash for p in pair}
        cards = self.client.get(self.url).json()
        self.assertEqual(len(cards), 2)
        for card in cards:
            self.assertIn(card["cover"], expected[card["id"]])
            self.assertEqual(set(card["hashes"]), expected[card["id"]])
            self.assertEqual(card["total"], 2)

    def test_dates(self):
        first = datetime(2024, 3, 1, tzinfo=UTC)
        photos = [
            create_test_photo(
                owner=self.user,
                exif_timestamp=d,
                timestamp=t,
                file_modified=None,
                captions_json=c,
            )
            for d, t, c in [
                (None, None, {}),
                (first.replace(day=2), first, {"user_caption": "note"}),
                (None, first, {"im2txt": "sky", "user_caption": "ignored"}),
                (first, None, {}),
            ]
        ]
        type(photos[0]).objects.filter(pk=photos[2].pk).update(town="Paris")
        draft = self.post(image_hashes=[p.image_hash for p in photos]).json()
        self.assertEqual(draft["total_days"], 2)
        self.assertEqual(draft["places"], ["Paris"])
        self.assertIn("Paris", draft["title"])
        a, b, c = draft["days"]
        self.assertEqual(a["date"], "2024-03-01")
        self.assertCountEqual([i["caption"] for i in a["items"]], ["sky", ""])
        self.assertEqual(b["items"][0]["caption"], "note")
        self.assertIsNone(c["date"])
        self.assertEqual(c["items"][0]["place"], "")

    def test_select_all(self):
        good = create_test_photo(owner=self.user)
        skip = create_test_photo(owner=self.user)
        create_test_photo(owner=self.user, out_of_library=True)
        create_test_photo(owner=create_test_user())
        result = self.post(select_all=True, query={}, excluded_hashes=[skip.image_hash])
        self.assertEqual(
            result.json(), self.post(image_hashes=[good.image_hash]).json()
        )

    def test_scope(self):
        other = create_test_user()
        good = create_test_photo(owner=self.user)
        bad = [
            create_test_photo(owner=self.user, **{key: True})
            for key in ("out_of_library", "in_trashcan", "hidden", "removed")
        ]
        bad.append(create_test_photo(owner=other))
        safe = self.post(image_hashes=[good.image_hash]).json()
        self.assertTrue(safe["days"])
        self.assertEqual(
            self.post(image_hashes=[p.image_hash for p in [good, *bad]]).json(), safe
        )
        self.assertEqual(
            self.post(image_hashes=[p.image_hash for p in bad]).json()["days"], []
        )
        for owner in (self.user, other):
            album = AlbumUser.objects.create(owner=owner, title="test")
            album.photos.add(good, *bad)
            result = self.post(album_id=album.pk).json()
            self.assertEqual(result["days"], safe["days"] if owner == self.user else [])
