"""Targeted tests for 1.9.0.15 Wave 2 folder explorer 1A endpoints."""

import os
import shutil
import tempfile
from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from api.models import File
from api.photos.paths import folder_direct_path_q
from api.tests.utils import create_test_file, create_test_photo, create_test_user


class FolderExplorer1ATests(TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="lp-explorer-1a-")
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        self.settings_ctx = override_settings(DATA_ROOT=self.root)
        self.settings_ctx.enable()
        self.addCleanup(self.settings_ctx.disable)
        self.user = create_test_user(scan_directory=self.root)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _add_photo(self, folder_path: str, filename: str, *, out_of_library: bool = False):
        os.makedirs(folder_path, exist_ok=True)
        photo = create_test_photo(
            owner=self.user,
            exif_timestamp=timezone.now() - timedelta(days=1),
            out_of_library=out_of_library,
        )
        file_obj = create_test_file(
            os.path.join(folder_path, filename), self.user, file_type=File.IMAGE
        )
        photo.files.add(file_obj)
        photo.main_file = file_obj
        photo.save(update_fields=["main_file"])
        return photo

    def test_direct_only_excludes_subfolders_and_out_of_library(self):
        parent = os.path.join(self.root, "2025")
        child = os.path.join(parent, "Trip")
        self._add_photo(parent, "direct.jpg")
        self._add_photo(child, "nested.jpg")
        self._add_photo(parent, "private.jpg", out_of_library=True)

        # Default (recursive) includes both direct and nested, still excludes out_of_library
        res_all = self.client.get("/api/days/", {"folder": parent})
        self.assertEqual(res_all.status_code, 200)
        total_all = sum(g["numberOfItems"] for g in res_all.json()["results"])
        self.assertEqual(total_all, 2)

        # direct_only=1 includes only direct.jpg
        res_direct = self.client.get("/api/days/", {"folder": parent, "direct_only": "1"})
        self.assertEqual(res_direct.status_code, 200)
        total_direct = sum(g["numberOfItems"] for g in res_direct.json()["results"])
        self.assertEqual(total_direct, 1)

    def test_folder_direct_path_q_windows_mixed_separators_and_case(self):
        q = folder_direct_path_q("file__path", r"D:\Photos\2025/")
        self.assertIn("file__path__iregex", dict(q.children))
        pattern = dict(q.children)["file__path__iregex"]
        import re

        self.assertIsNotNone(re.match(pattern, r"d:\photos\2025\IMG_001.JPG", re.IGNORECASE))
        self.assertIsNotNone(re.match(pattern, "D:/Photos/2025/IMG_001.JPG", re.IGNORECASE))
        self.assertIsNone(re.match(pattern, r"D:\Photos\2025\Sub\IMG_001.JPG", re.IGNORECASE))
        self.assertIsNone(re.match(pattern, r"D:\Photos\2025_extra\IMG_001.JPG", re.IGNORECASE))

    def test_include_empty_lists_empty_subfolders_and_respects_excluded_folders(self):
        os.makedirs(os.path.join(self.root, "EmptyDir"), exist_ok=True)
        os.makedirs(os.path.join(self.root, "ExcludedDir"), exist_ok=True)
        os.makedirs(os.path.join(self.root, "WithPhoto"), exist_ok=True)
        self._add_photo(os.path.join(self.root, "WithPhoto"), "a.jpg")

        self.user.excluded_folders = [os.path.join(self.root, "ExcludedDir")]
        self.user.save(update_fields=["excluded_folders"])

        # Without include_empty: only WithPhoto
        res_default = self.client.get("/api/folders/subfolders/", {"path": self.root})
        self.assertEqual(res_default.status_code, 200)
        self.assertEqual([r["name"] for r in res_default.json()["results"]], ["WithPhoto"])
        self.assertEqual(res_default.json()["library_roots"], [os.path.normpath(self.root)])

        # With include_empty=1: EmptyDir + WithPhoto, ExcludedDir still hidden
        res_empty = self.client.get(
            "/api/folders/subfolders/", {"path": self.root, "include_empty": "1"}
        )
        self.assertEqual(res_empty.status_code, 200)
        self.assertEqual(
            [r["name"] for r in res_empty.json()["results"]], ["EmptyDir", "WithPhoto"]
        )

        # Direct access to excluded folder is 403
        res_excluded = self.client.get(
            "/api/folders/subfolders/",
            {"path": os.path.join(self.root, "ExcludedDir"), "include_empty": "1"},
        )
        self.assertEqual(res_excluded.status_code, 403)

    def test_special_chars_folder_subfolders_and_direct_only(self):
        special_dir = os.path.join(self.root, "1photo&video")
        child_dir = os.path.join(special_dir, "Sub&A #1+ 旅行")
        empty_sub = os.path.join(special_dir, "Empty&Sub")
        os.makedirs(empty_sub, exist_ok=True)
        self._add_photo(child_dir, "nested&1.jpg")

        # 0 direct photos in 1photo&video, 1 in nested subfolder
        res_direct = self.client.get(
            "/api/days/", {"folder": special_dir, "direct_only": "1"}
        )
        self.assertEqual(res_direct.status_code, 200)
        self.assertEqual(
            sum(g["numberOfItems"] for g in res_direct.json()["results"]), 0
        )

        res_recursive = self.client.get("/api/days/", {"folder": special_dir})
        self.assertEqual(res_recursive.status_code, 200)
        self.assertEqual(
            sum(g["numberOfItems"] for g in res_recursive.json()["results"]), 1
        )

        res_child_direct = self.client.get(
            "/api/days/", {"folder": child_dir, "direct_only": "1"}
        )
        self.assertEqual(res_child_direct.status_code, 200)
        self.assertEqual(
            sum(g["numberOfItems"] for g in res_child_direct.json()["results"]), 1
        )

        # Subfolders listing with default include_empty=0: only non-empty subfolder, path intact
        res_sub_default = self.client.get(
            "/api/folders/subfolders/", {"path": special_dir}
        )
        self.assertEqual(res_sub_default.status_code, 200)
        self.assertEqual(res_sub_default.json()["current_path"], special_dir)
        self.assertEqual(
            [r["name"] for r in res_sub_default.json()["results"]], ["Sub&A #1+ 旅行"]
        )

        # With include_empty=1: both Empty&Sub and Sub&A #1+ 旅行
        res_sub_empty = self.client.get(
            "/api/folders/subfolders/", {"path": special_dir, "include_empty": "1"}
        )
        self.assertEqual(res_sub_empty.status_code, 200)
        self.assertEqual(
            [r["name"] for r in res_sub_empty.json()["results"]],
            ["Empty&Sub", "Sub&A #1+ 旅行"],
        )
