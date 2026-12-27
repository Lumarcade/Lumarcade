import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from api.models.duplicate import Duplicate
from api.models.photo import restore_photos
from api.models.photo_stack import PhotoStack
from api.photos import smart_pick
from api.tests.utils import create_test_face, create_test_photo, create_test_user


class SmartPickTests(APITestCase):
    url = "/api/windows/smart-pick/"

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.enterContext(override_settings(BASE_DATA=folder.name))
        self.user = create_test_user()
        self.client.force_authenticate(self.user)
        self.a, self.b = [create_test_photo(owner=self.user) for _ in range(2)]
        self.group = PhotoStack.objects.create(owner=self.user, stack_type="burst", primary_photo=self.b)
        self.group.photos.add(self.a, self.b)
        self.params = {"kind": "burst", "group": str(self.group.pk)}

    def pick(self):
        result = self.client.get(self.url, self.params)
        self.assertEqual(result.status_code, 200)
        return result.json()

    @patch.object(smart_pick, "sharpness")
    def test_fallback_burst_trash_and_restore(self, sharp):
        sharp.side_effect = lambda p: 350 if p.pk == self.a.pk else 30
        pick = self.pick()
        self.assertFalse(pick["enhanced"])
        self.assertEqual(pick["best"], str(self.a.pk))
        self.assertIn("sharp", pick["reasons"])
        original = Path(self.b.main_file.path)
        self.assertEqual(self.client.post(self.url, self.params | pick, format="json").status_code, 204)
        self.group.refresh_from_db()
        self.assertEqual(self.group.primary_photo, self.a)
        self.b.refresh_from_db()
        self.assertTrue(self.b.in_trashcan)
        self.assertIsNotNone(self.b.trashed_at)
        self.assertTrue(original.exists())
        self.assertEqual(restore_photos(self.group.photos.filter(in_trashcan=True)), 1)

    def test_duplicate_revert(self):
        group = Duplicate.objects.create(owner=self.user)
        group.photos.add(self.a, self.b)
        self.params = {"kind": "duplicate", "group": str(group.pk)}
        pick = self.pick()
        self.assertEqual(self.client.post(self.url, self.params | pick, format="json").status_code, 204)
        self.assertEqual(group.photos.filter(in_trashcan=True).count(), 1)
        self.assertEqual(group.revert(), 1)

    def test_scope_and_stale_review(self):
        pick = self.pick()
        self.group.photos.add(create_test_photo(owner=self.user))
        self.assertEqual(self.client.post(self.url, self.params | pick, format="json").status_code, 409)
        self.group.photos.add(create_test_photo(owner=self.user, out_of_library=True))
        self.assertEqual(self.client.get(self.url, self.params).status_code, 204)
        self.assertEqual(self.client.post(self.url, self.params | pick, format="json").status_code, 409)
        self.assertFalse(self.group.photos.filter(in_trashcan=True).exists())
        self.client.force_authenticate(create_test_user())
        self.assertEqual(self.client.get(self.url, self.params).status_code, 404)
        self.client.force_authenticate(None)
        self.assertIn(self.client.get(self.url, self.params).status_code, (401, 403))

    @patch.object(smart_pick, "sharpness", return_value=100)
    def test_portrait_and_optional_penalties(self, sharp):
        create_test_face(photo=self.a, sharpness=200)
        create_test_face(photo=self.b, sharpness=150)
        self.assertIn("portrait", self.pick()["reasons"])
        for penalty in [(True, False), (False, True)]:
            with patch.object(smart_pick, "detector", return_value=object()), patch.object(
                smart_pick, "inspect_face", side_effect=lambda _, f: penalty if f.photo_id == self.a.pk else (False, False)
            ):
                pick = self.pick()
                self.assertEqual(pick["best"], str(self.b.pk))
                self.assertEqual(pick["reasons"], ["open", "straight"])

    def test_real_thumbnail_and_missing_fallback(self):
        from io import BytesIO

        from PIL import Image

        image = BytesIO()
        Image.new("RGB", (128, 128), "gray").save(image, "PNG")
        with patch.object(smart_pick, "preview_bytes", side_effect=[b"", b"", image.getvalue()]):
            self.assertEqual(smart_pick.sharpness(self.a), 0)
        with patch.object(smart_pick, "preview_bytes", return_value=b"broken"):
            self.assertIsNone(smart_pick.sharpness(self.a))

    def test_landmark_geometry(self):
        mesh = [[0, 0]] * 478
        mesh[33], mesh[133], mesh[362], mesh[263], mesh[1] = [10, 30], [30, 30], [90, 30], [110, 30], [60, 60]
        mesh[159] = mesh[158] = mesh[386] = mesh[385] = [0, 5]
        self.assertEqual(smart_pick.eye_pose(mesh), (False, False))
        mesh[159] = mesh[158] = [0, 1]
        mesh[1] = [95, 50]
        self.assertEqual(smart_pick.eye_pose(mesh), (True, True))

    @patch.object(smart_pick, "sharpness")
    def test_blur_review_only(self, sharp):
        for flags in ({"video": True}, {"hidden": True}, {"in_trashcan": True}, {"out_of_library": True}, {"removed": True}):
            create_test_photo(owner=self.user, **flags)
        create_test_photo(owner=create_test_user())
        sharp.side_effect = lambda p: 300 if p.pk == self.a.pk else 10
        page = self.client.get("/api/windows/cleanup/?pool=blurry").json()
        self.assertEqual(page["items"], [{"image_hash": self.b.image_hash, "video": False}])
        self.assertEqual(sharp.call_count, 2)
        self.b.refresh_from_db()
        self.assertFalse(self.b.in_trashcan)
