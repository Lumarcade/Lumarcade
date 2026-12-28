"""Tests for quick duplicate scan, deep match_reasons, group meta, stats, and auto-pick."""

from __future__ import annotations

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.duplicates.detection import detect_exact_copies, detect_visual_duplicates
from api.duplicates.quick_scan import quick_scan_duplicates
from api.models.duplicate import Duplicate
from api.models.photo_metadata import PhotoMetadata
from api.tests.utils import create_test_duplicate, create_test_photo, create_test_user
from api.tests.vault.test_private_door import PASSPHRASE, PORT


class QuickScanAndMetaTestCase(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _make_photo(
        self,
        *,
        owner=None,
        video: bool = False,
        size: int = 1024,
        video_length: str | None = None,
        width: int | None = 1920,
        height: int | None = 1080,
        path: str | None = None,
        hidden: bool = False,
        in_trashcan: bool = False,
        removed: bool = False,
        out_of_library: bool = False,
    ):
        photo = create_test_photo(
            owner=owner or self.user,
            video=video,
            hidden=hidden,
            in_trashcan=in_trashcan,
            removed=removed,
            out_of_library=out_of_library,
        )
        photo.size = size
        photo.video_length = video_length
        photo.save(update_fields=["size", "video_length"])
        if path and photo.main_file:
            photo.main_file.path = path
            photo.main_file.save(update_fields=["path"])
        if width is not None or height is not None:
            PhotoMetadata.objects.update_or_create(
                photo=photo,
                defaults={"width": width, "height": height},
            )
        return photo

    def test_quick_scan_strict_and_loose_modes(self) -> None:
        # Strict video pair (same size, <=1s diff)
        v1 = self._make_photo(video=True, size=5000, video_length="10.0")
        v2 = self._make_photo(video=True, size=5000, video_length="10.8")
        # Compressed copy (different size, same duration) - only caught in loose mode
        v3 = self._make_photo(video=True, size=2500, video_length="10.4")
        # Unrelated video (>1s away)
        self._make_photo(video=True, size=5000, video_length="25.0")

        # Strict photo pair (same size + resolution)
        p1 = self._make_photo(video=False, size=4096, width=4000, height=3000)
        p2 = self._make_photo(video=False, size=4096, width=4000, height=3000)
        # Same size but different resolution (never grouped in quick scan)
        self._make_photo(video=False, size=4096, width=3000, height=2000)

        # Dry run first: leaves DB empty
        dry_resp = self.client.post(
            "/api/windows/duplicates/quick-scan/",
            {"mode": "strict", "dry_run": True},
            format="json",
        )
        self.assertEqual(dry_resp.status_code, 200)
        self.assertTrue(dry_resp.json()["dry_run"])
        self.assertEqual(dry_resp.json()["groups_found"], 2)
        self.assertEqual(dry_resp.json()["groups_created"], 0)
        self.assertEqual(Duplicate.objects.filter(owner=self.user).count(), 0)

        # Strict run
        strict_resp = self.client.post(
            "/api/windows/duplicates/quick-scan/",
            {"mode": "strict"},
            format="json",
        )
        self.assertEqual(strict_resp.status_code, 200)
        strict_data = strict_resp.json()
        self.assertEqual(strict_data["groups_found"], 2)
        self.assertEqual(strict_data["groups_created"], 2)
        self.assertEqual(strict_data["video_groups"], 1)
        self.assertEqual(strict_data["photo_groups"], 1)

        quick_groups = Duplicate.objects.filter(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH
        )
        self.assertEqual(quick_groups.count(), 2)
        video_group = quick_groups.filter(photos=v1).get()
        self.assertEqual(set(video_group.photos.values_list("pk", flat=True)), {v1.pk, v2.pk})
        self.assertEqual(video_group.match_reasons, ["same_size", "duration_within_1s"])

        photo_group = quick_groups.filter(photos=p1).get()
        self.assertEqual(set(photo_group.photos.values_list("pk", flat=True)), {p1.pk, p2.pk})
        self.assertEqual(photo_group.match_reasons, ["same_size", "same_resolution"])

        # Loose run: groups v1, v2, v3 together with same_duration_loose (different sizes)
        loose_resp = self.client.post(
            "/api/windows/duplicates/quick-scan/",
            {"mode": "loose"},
            format="json",
        )
        self.assertEqual(loose_resp.status_code, 200)
        loose_data = loose_resp.json()
        self.assertEqual(loose_data["groups_found"], 2)
        video_group_loose = Duplicate.objects.get(
            owner=self.user,
            duplicate_type=Duplicate.DuplicateType.QUICK_MATCH,
            photos=v3,
        )
        self.assertEqual(
            set(video_group_loose.photos.values_list("pk", flat=True)),
            {v1.pk, v2.pk, v3.pk},
        )
        self.assertEqual(video_group_loose.match_reasons, ["same_duration_loose"])

        # Loose mode with identical sizes also attaches same_size
        v3.size = 5000
        v3.save(update_fields=["size"])
        self.client.post(
            "/api/windows/duplicates/quick-scan/",
            {"mode": "loose"},
            format="json",
        )
        video_group_loose.refresh_from_db()
        self.assertEqual(
            video_group_loose.match_reasons, ["same_duration_loose", "same_size"]
        )

    def test_quick_scan_handles_corrupt_video_length_without_500(self) -> None:
        for bad in (None, "", "abc", "NaN", "inf", "-5", "0"):
            self._make_photo(video=True, size=9999, video_length=bad)
        self._make_photo(video=True, size=9999, video_length="12.0")
        resp = self.client.post(
            "/api/windows/duplicates/quick-scan/",
            {"mode": "loose"},
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["groups_found"], 0)

    def test_quick_scan_idempotency_preserves_dismissed_and_deep_groups(self) -> None:
        p1 = self._make_photo(size=7000, width=2000, height=1500)
        p2 = self._make_photo(size=7000, width=2000, height=1500)
        p3 = self._make_photo(size=8000, width=2000, height=1500)
        p4 = self._make_photo(size=8000, width=2000, height=1500)

        # Unrelated deep groups must remain untouched
        exact = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.EXACT_COPY
        )
        exact.photos.add(p1, p3)
        visual = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.VISUAL_DUPLICATE
        )
        visual.photos.add(p2, p4)

        self.client.post("/api/windows/duplicates/quick-scan/", {"mode": "strict"}, format="json")
        g1 = Duplicate.objects.get(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH, photos=p1
        )
        g2 = Duplicate.objects.get(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH, photos=p3
        )
        g1.note = "keep note"
        g1.user_tags = ["vacation"]
        g1.save(update_fields=["note", "user_tags"])
        g2.dismiss()

        # Re-run: g1 keeps id/note/user_tags, g2 stays dismissed and is not recreated
        rerun = self.client.post(
            "/api/windows/duplicates/quick-scan/", {"mode": "strict"}, format="json"
        )
        self.assertEqual(rerun.status_code, 200)
        self.assertEqual(rerun.json()["groups_created"], 0)
        self.assertEqual(rerun.json()["groups_updated"], 1)
        g1.refresh_from_db()
        g2.refresh_from_db()
        self.assertEqual(g1.note, "keep note")
        self.assertEqual(g1.user_tags, ["vacation"])
        self.assertEqual(g2.review_status, Duplicate.ReviewStatus.DISMISSED)
        self.assertTrue(Duplicate.objects.filter(pk=exact.pk).exists())
        self.assertTrue(Duplicate.objects.filter(pk=visual.pk).exists())

    def test_deep_detection_populates_match_reasons(self) -> None:
        p1 = self._make_photo(size=4321, width=1600, height=1200)
        p2 = self._make_photo(size=4321, width=1600, height=1200)
        p1.image_hash = "samehash1234567890"
        p2.image_hash = "samehash1234567890"
        p1.save(update_fields=["image_hash"])
        p2.save(update_fields=["image_hash"])

        detect_exact_copies(self.user)
        exact = Duplicate.objects.get(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.EXACT_COPY
        )
        self.assertIn("same_image_hash", exact.match_reasons)
        self.assertIn("same_size", exact.match_reasons)
        self.assertIn("same_resolution", exact.match_reasons)

        v1 = self._make_photo(size=3000, width=1000, height=1000)
        v2 = self._make_photo(size=3100, width=1000, height=1000)
        v1.perceptual_hash = "0000000000000000"
        v2.perceptual_hash = "0000000000000001"
        v1.save(update_fields=["perceptual_hash"])
        v2.save(update_fields=["perceptual_hash"])

        detect_visual_duplicates(self.user, threshold=5)
        visual = Duplicate.objects.get(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.VISUAL_DUPLICATE
        )
        self.assertIn("phash_dist:1", visual.match_reasons)
        self.assertIn("same_resolution", visual.match_reasons)

    def test_meta_patch_validation_ownership_and_isolation(self) -> None:
        p1 = self._make_photo()
        p2 = self._make_photo()
        group = create_test_duplicate(
            owner=self.user,
            duplicate_type=Duplicate.DuplicateType.QUICK_MATCH,
            match_reasons=["same_size", "same_resolution"],
        )
        group.photos.add(p1, p2)

        ok = self.client.patch(
            f"/api/windows/duplicates/{group.id}/meta/",
            {"note": "  from phone  ", "user_tags": ["  trip ", "", "trip", "2026"]},
            format="json",
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["note"], "from phone")
        self.assertEqual(ok.json()["user_tags"], ["trip", "2026"])
        self.assertEqual(ok.json()["match_reasons"], ["same_size", "same_resolution"])

        # Rejects tag > 32 chars and > 20 tags
        too_long = self.client.patch(
            f"/api/windows/duplicates/{group.id}/meta/",
            {"user_tags": ["x" * 33]},
            format="json",
        )
        self.assertEqual(too_long.status_code, 400)

        too_many = self.client.patch(
            f"/api/windows/duplicates/{group.id}/meta/",
            {"user_tags": [f"t{i}" for i in range(21)]},
            format="json",
        )
        self.assertEqual(too_many.status_code, 400)

        # Cross-user forbidden / hidden as 404
        other_client = APIClient()
        other_client.force_authenticate(user=self.other)
        self.assertEqual(
            other_client.patch(
                f"/api/windows/duplicates/{group.id}/meta/",
                {"note": "hijack"},
                format="json",
            ).status_code,
            404,
        )

        # Vault-only group returns 404
        vp1 = self._make_photo(hidden=True, out_of_library=True)
        vp2 = self._make_photo(hidden=True, out_of_library=True)
        vault_group = create_test_duplicate(owner=self.user)
        vault_group.photos.add(vp1, vp2)
        self.assertEqual(
            self.client.patch(
                f"/api/windows/duplicates/{vault_group.id}/meta/",
                {"note": "vault"},
                format="json",
            ).status_code,
            404,
        )

    @override_settings(PRIVATE_DOOR_PORT=PORT)
    def test_private_door_blocks_quick_scan_and_meta_and_main_excludes_vault(self) -> None:
        vp1 = self._make_photo(size=6666, width=1200, height=900, hidden=True, out_of_library=True)
        vp2 = self._make_photo(size=6666, width=1200, height=900, hidden=True, out_of_library=True)
        lp1 = self._make_photo(size=6666, width=1200, height=900)
        group = create_test_duplicate(owner=self.user)
        group.photos.add(lp1, self._make_photo(size=6666, width=1200, height=900))

        # Main library quick scan must never touch vault photos
        res = quick_scan_duplicates(self.user, mode="strict")
        self.assertEqual(res["groups_found"], 1)
        self.assertFalse(
            Duplicate.objects.filter(
                owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH, photos=vp1
            ).exists()
        )
        self.assertFalse(
            Duplicate.objects.filter(
                owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH, photos=vp2
            ).exists()
        )

        # Locked 8001 -> 403
        self.client.post("/api/vault/passphrase/", {"passphrase": PASSPHRASE}, format="json")
        self.assertEqual(
            self.client.post(
                "/api/windows/duplicates/quick-scan/",
                {"mode": "strict"},
                format="json",
                SERVER_PORT=str(PORT),
            ).status_code,
            403,
        )

        # Unlocked 8001 -> still 403 for main-library duplicate endpoints
        unlock = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            format="json",
            SERVER_PORT=str(PORT),
        )
        self.client.cookies["vault_grant"] = unlock.json()["token"]
        self.assertEqual(
            self.client.post(
                "/api/windows/duplicates/quick-scan/",
                {"mode": "strict"},
                format="json",
                SERVER_PORT=str(PORT),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/windows/duplicates/{group.id}/meta/",
                {"note": "blocked"},
                format="json",
                SERVER_PORT=str(PORT),
            ).status_code,
            403,
        )

    def test_stats_excludes_trashed_and_removed_and_matches_list(self) -> None:
        # Live group (counts as 1)
        live1 = self._make_photo()
        live2 = self._make_photo()
        live_group = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH
        )
        live_group.photos.add(live1, live2)

        # Group whose photos were trashed/removed outside duplicate resolution (must NOT count)
        dead1 = self._make_photo(in_trashcan=True)
        dead2 = self._make_photo(removed=True)
        dead_group = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.EXACT_COPY
        )
        dead_group.photos.add(dead1, dead2)

        # Hidden / vault photo (must NOT count in total_photos or photos_in_duplicates)
        self._make_photo(hidden=True, out_of_library=True)

        list_resp = self.client.get("/api/duplicates/")
        stats_resp = self.client.get("/api/duplicates/stats/")
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(stats_resp.status_code, 200)
        stats = stats_resp.json()
        self.assertEqual(stats["total_duplicates"], list_resp.json()["count"])
        self.assertEqual(stats["total_duplicates"], 1)
        self.assertEqual(stats["by_type"]["quick_match"], 1)
        self.assertEqual(stats["by_type"]["exact_copy"], 0)
        self.assertEqual(stats["photos_in_duplicates"], 2)
        self.assertEqual(stats["total_photos"], 2)

    def test_auto_select_best_photo_consistent_across_detail_and_auto_resolve(self) -> None:
        # Exact copy: shortest path wins even if another has higher resolution
        e1 = self._make_photo(width=4000, height=3000, size=5000, path="/long/nested/copy.jpg")
        e2 = self._make_photo(width=1000, height=1000, size=5000, path="/a.jpg")
        exact = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.EXACT_COPY
        )
        exact.photos.add(e1, e2)

        detail_exact = self.client.get(f"/api/duplicates/{exact.id}/").json()
        self.assertEqual(detail_exact["suggested_photo_id"], str(e2.id))
        auto_exact = self.client.post(
            "/api/duplicates/auto-resolve/", {"ids": [str(exact.id)]}, format="json"
        )
        self.assertEqual(auto_exact.status_code, 200)
        exact.refresh_from_db()
        self.assertEqual(exact.kept_photo_id, e2.id)

        # Quick match: highest resolution -> largest size -> shortest path wins
        q1 = self._make_photo(width=1920, height=1080, size=9000, path="/a.mp4")
        q2 = self._make_photo(width=3840, height=2160, size=4000, path="/very/long/4k.mp4")
        quick = create_test_duplicate(
            owner=self.user, duplicate_type=Duplicate.DuplicateType.QUICK_MATCH
        )
        quick.photos.add(q1, q2)

        detail_quick = self.client.get(f"/api/duplicates/{quick.id}/").json()
        self.assertEqual(detail_quick["suggested_photo_id"], str(q2.id))
        auto_quick = self.client.post(
            "/api/duplicates/auto-resolve/", {"ids": [str(quick.id)]}, format="json"
        )
        self.assertEqual(auto_quick.status_code, 200)
        quick.refresh_from_db()
        self.assertEqual(quick.kept_photo_id, q2.id)
