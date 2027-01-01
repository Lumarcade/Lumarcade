from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from api.models.scopes import set_private_door
from api.tests.utils import (
    create_test_face,
    create_test_person,
    create_test_photo,
    create_test_user,
)
from api.views.albums import PersonViewSet


class PrivatePersonIsolationTest(TestCase):
    def setUp(self):
        self.user = create_test_user()
        self.library = create_test_photo(owner=self.user)
        self.private = create_test_photo(
            owner=self.user, out_of_library=True, hidden=True
        )
        self.mixed = create_test_person(
            cluster_owner=self.user, cover_photo=self.library
        )
        self.public_only = create_test_person(cluster_owner=self.user)
        self.public_face = create_test_face(
            photo=self.library, person=self.mixed, image="public.jpg"
        )
        create_test_face(photo=self.library, person=self.public_only)
        create_test_face(photo=self.private, person=self.mixed, image="private.jpg")
        self.mixed.cover_face = self.public_face
        self.mixed.save(update_fields=["cover_face"])

    def test_private_list_and_cover_use_only_private_faces(self):
        request = APIRequestFactory().get("/api/persons/")
        force_authenticate(request, user=self.user)
        set_private_door(True)
        try:
            response = PersonViewSet.as_view({"get": "list"})(request)
            self.assertEqual(response.status_code, 200)
            rows = response.data["results"]
            self.assertEqual([row["id"] for row in rows], [self.mixed.id])
            self.assertEqual(rows[0]["face_count"], 1)
            self.assertEqual(rows[0]["face_photo_url"], self.private.image_hash)
            self.assertTrue(rows[0]["face_url"].endswith("private.jpg"))
        finally:
            set_private_door(False)


class PrivateAlbumIsolationTest(TestCase):
    def setUp(self):
        from django.utils import timezone

        from api.tests.utils import (
            create_test_album_auto,
            create_test_album_place,
            create_test_album_thing,
            create_test_album_user,
        )

        self.user = create_test_user()
        self.public = create_test_photo(owner=self.user)
        self.private = create_test_photo(
            owner=self.user, out_of_library=True, hidden=True
        )
        self.albums = []
        for maker, kwargs in (
            (create_test_album_place, {}),
            (create_test_album_thing, {"thing_type": "hashtag_attribute"}),
            (
                create_test_album_auto,
                {"timestamp": timezone.now(), "created_on": timezone.now()},
            ),
            (create_test_album_user, {}),
        ):
            mixed = maker(owner=self.user, title="mixed", **kwargs)
            public_kwargs = dict(kwargs)
            if "timestamp" in public_kwargs:
                from datetime import timedelta

                public_kwargs["timestamp"] += timedelta(days=1)
            public = maker(owner=self.user, title="public only", **public_kwargs)
            mixed.photos.add(self.public, self.private)
            public.photos.add(self.public)
            self.albums.append((mixed, public))

    def test_cards_filter_and_cover_per_door(self):
        from api.views.album_auto import AlbumAutoListViewSet
        from api.views.albums import (
            AlbumPlaceListViewSet,
            AlbumThingListViewSet,
            AlbumUserListViewSet,
        )

        views = (
            AlbumPlaceListViewSet,
            AlbumThingListViewSet,
            AlbumAutoListViewSet,
            AlbumUserListViewSet,
        )
        for private in (False, True):
            set_private_door(private)
            try:
                for view, (mixed, public) in zip(views, self.albums):
                    with self.subTest(private=private, view=view.__name__):
                        request = APIRequestFactory().get("/api/albums/list/")
                        force_authenticate(request, user=self.user)
                        response = view.as_view({"get": "list"})(request)
                        self.assertEqual(response.status_code, 200)
                        rows = response.data["results"]
                        ids = {row["id"] for row in rows}
                        self.assertIn(mixed.id, ids)
                        self.assertEqual(public.id in ids, not private)
                        row = next(row for row in rows if row["id"] == mixed.id)
                        self.assertEqual(row["photo_count"], 1)
                        expected = (
                            self.private.image_hash
                            if private
                            else self.public.image_hash
                        )
                        if "cover_photos" in row:
                            self.assertEqual(
                                {photo["image_hash"] for photo in row["cover_photos"]},
                                {expected},
                            )
                        else:
                            self.assertEqual(
                                (row.get("cover_photo") or row["photos"])["image_hash"],
                                expected,
                            )
            finally:
                set_private_door(False)

    def test_album_lists_through_unlocked_private_port(self):
        from rest_framework.test import APIClient

        client = APIClient()
        client.force_authenticate(user=self.user)
        urls = (
            "/api/albums/place/list/",
            "/api/albums/thing/list/",
            "/api/albums/auto/list/",
            "/api/albums/user/list/",
        )
        with self.settings(PRIVATE_DOOR_PORT=8001):
            response = client.post(
                "/api/vault/passphrase/",
                {"passphrase": "correct horse battery"},
                format="json",
            )
            self.assertEqual(response.status_code, 200)
            response = client.post(
                "/api/vault/unlock/",
                {"passphrase": "correct horse battery"},
                format="json",
                SERVER_PORT="8001",
            )
            self.assertEqual(response.status_code, 200)
            client.cookies["vault_grant"] = response.json()["token"]
            for url, (mixed, public) in zip(urls, self.albums):
                with self.subTest(url=url):
                    normal = client.get(url, SERVER_PORT="8000")
                    private = client.get(url, SERVER_PORT="8001")
                    self.assertEqual(normal.status_code, 200)
                    self.assertEqual(private.status_code, 200)
                    self.assertIn(
                        public.id, {r["id"] for r in normal.json()["results"]}
                    )
                    rows = private.json()["results"]
                    self.assertEqual({r["id"] for r in rows}, {mixed.id})
                    self.assertEqual(rows[0]["photo_count"], 1)
                    self.assertNotIn(self.public.image_hash, str(rows))
                    self.assertIn(self.private.image_hash, str(rows))

    def test_details_reject_public_only_and_hide_public_photos(self):
        from api.views.album_auto import AlbumAutoViewSet
        from api.views.albums import (
            AlbumPlaceViewSet,
            AlbumThingViewSet,
            AlbumUserViewSet,
        )

        views = (
            AlbumPlaceViewSet,
            AlbumThingViewSet,
            AlbumAutoViewSet,
            AlbumUserViewSet,
        )
        set_private_door(True)
        try:
            for view, (mixed, public) in zip(views, self.albums):
                for album, status in ((mixed, 200), (public, 404)):
                    with self.subTest(view=view.__name__, album=album.title):
                        request = APIRequestFactory().get("/api/albums/detail/")
                        force_authenticate(request, user=self.user)
                        response = view.as_view({"get": "retrieve"})(
                            request, pk=album.pk
                        )
                        self.assertEqual(response.status_code, status)
                        if status == 200:
                            self.assertNotIn(self.public.image_hash, str(response.data))
                            self.assertIn(self.private.image_hash, str(response.data))
        finally:
            set_private_door(False)


class PrivateTagAndFolderIsolationTest(TestCase):
    def setUp(self):
        from api.tests.utils import create_test_tag

        self.user = create_test_user()
        self.public = create_test_photo(owner=self.user)
        self.private = create_test_photo(
            owner=self.user, out_of_library=True, hidden=True
        )
        self.mixed = create_test_tag(owner=self.user, name="mixed")
        self.public_only = create_test_tag(owner=self.user, name="public")
        self.mixed.photos.add(self.public, self.private)
        self.public_only.photos.add(self.public)

    def test_tag_cards(self):
        from api.views.tags import TagViewSet

        for private in (False, True):
            set_private_door(private)
            try:
                request = APIRequestFactory().get("/api/tags/")
                force_authenticate(request, user=self.user)
                response = TagViewSet.as_view({"get": "list"})(request)
                rows = response.data["results"]
                self.assertEqual(
                    self.public_only.id in {r["id"] for r in rows}, not private
                )
                row = next(r for r in rows if r["id"] == self.mixed.id)
                self.assertEqual(row["photo_count"], 1)
                expected = self.private if private else self.public
                self.assertEqual(
                    {p["image_hash"] for p in row["cover_photos"]},
                    {expected.image_hash},
                )
            finally:
                set_private_door(False)

    def test_folder_counts_and_covers(self):
        import os

        from api.models import File
        from api.tests.utils import create_test_file
        from api.views.album_folder import _folder_listing

        root = os.path.join(os.environ["TEMP"], "isolation-virtual")
        mixed = os.path.join(root, "mixed")
        public = os.path.join(root, "public")
        for photo, path in (
            (self.public, mixed),
            (self.public, public),
            (self.private, mixed),
        ):
            file = create_test_file(
                os.path.join(path, str(photo.pk) + ".jpg"),
                self.user,
                file_type=File.IMAGE,
            )
            photo.files.add(file)
        entries = [("mixed", mixed, 0), ("public", public, 0)]
        for private in (False, True):
            set_private_door(private)
            try:
                rows = _folder_listing(self.user, entries)
                self.assertEqual(
                    {r["name"] for r in rows},
                    {"mixed"} if private else {"mixed", "public"},
                )
                row = next(r for r in rows if r["name"] == "mixed")
                self.assertEqual(row["photo_count"], 1)
                expected = self.private if private else self.public
                self.assertEqual(row["cover_photo"]["image_hash"], expected.image_hash)
            finally:
                set_private_door(False)

    def test_folder_endpoint_filters_before_pagination(self):
        import os
        from unittest.mock import patch

        from api.models import File
        from api.tests.utils import create_test_file
        from api.views.album_folder import FolderNavigationViewSet

        root = os.path.join(os.environ["TEMP"], "private-folder-root")
        mixed, public = (os.path.join(root, name) for name in ("mixed", "public"))
        for photo, path in (
            (self.public, mixed),
            (self.public, public),
            (self.private, mixed),
        ):
            photo.files.add(
                create_test_file(
                    os.path.join(path, str(photo.pk) + ".jpg"),
                    self.user,
                    file_type=File.IMAGE,
                )
            )
        entries = [("mixed", mixed, 0), ("public", public, 0)]
        request = APIRequestFactory().get(
            "/api/folders/subfolders/", {"include_empty": "true"}
        )
        force_authenticate(request, user=self.user)
        set_private_door(True)
        try:
            with (
                patch("api.views.album_folder._default_path", return_value=root),
                patch("api.views.album_folder._check_access"),
                patch("api.views.album_folder._validate_path"),
                patch(
                    "api.views.album_folder._scan_folder_entries", return_value=entries
                ),
                patch("api.views.album_folder._readable_roots", return_value=[root]),
                patch("api.views.album_folder._parent_path", return_value=None),
            ):
                self.user.is_staff = True
                response = FolderNavigationViewSet.as_view({"get": "subfolders"})(
                    request
                )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data["count"], 1)
            self.assertEqual([r["name"] for r in response.data["results"]], ["mixed"])
        finally:
            set_private_door(False)
