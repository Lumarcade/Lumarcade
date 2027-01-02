"""Regression tests for 1.9.0.28 Batch 2 (private sandbox performance).

Covers:
- #17 Exact Multi-Index Hashing (MIH) clustering equivalence vs brute-force O(N^2)
- #17 Incremental pHash cache, snapshot reuse, and async enqueue_task deduplication
- #18 Process-local sandbox metadata cache & concurrent sectioned atomic writes
- #18 Page-scoped DB hydration and media URL signing for /api/vault/ocr/ and /api/vault/review/
"""

from __future__ import annotations

import json
import random
import shutil
import tempfile
import threading
from collections import defaultdict
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from api.duplicates.perceptual_hash import hamming_distance
from api.models import LongRunningJob, QueuedTask
from api.tests.utils import create_test_user
from api.vault import media as vault_media
from api.vault import sandbox_tools, storage
from api.vault.models import VaultItem
from api.views import vault as vault_views

PRIVATE_PORT = 8001
PASSPHRASE = "correct horse battery"


def _brute_force_clusters(candidates: list[tuple[int, str]], threshold: int) -> list[tuple[int, ...]]:
    n = len(candidates)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(n):
        _, h1 = candidates[i]
        for j in range(i + 1, n):
            _, h2 = candidates[j]
            if hamming_distance(h1, h2) <= threshold:
                union(i, j)

    groups: dict[int, list[int]] = defaultdict(list)
    for idx, (item_id, _) in enumerate(candidates):
        groups[find(idx)].append(item_id)
    return sorted(tuple(sorted(ids)) for ids in groups.values() if len(ids) >= 2)


def _canonical_clusters(clusters: list[list[int]]) -> list[tuple[int, ...]]:
    return sorted(tuple(sorted(ids)) for ids in clusters)


def _flip_bits(value: int, rng: random.Random, count: int) -> int:
    for bit in rng.sample(range(64), count):
        value ^= 1 << bit
    return value


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class VaultSandboxPerf19028Tests(APITestCase):
    def setUp(self) -> None:
        self.data_root = tempfile.mkdtemp(prefix="vault-perf-test-")
        override = override_settings(BASE_DATA=self.data_root)
        override.enable()
        self.addCleanup(shutil.rmtree, self.data_root, ignore_errors=True)
        self.addCleanup(override.disable)
        self.addCleanup(sandbox_tools.clear_sandbox_meta_cache)
        sandbox_tools.clear_sandbox_meta_cache()

        self.user = create_test_user()
        self.client.force_authenticate(user=self.user)

        resp = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200, resp.content)

        unlock_resp = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(unlock_resp.status_code, 200, unlock_resp.content)
        self.token = str(unlock_resp.json()["token"])

    def _pget(self, url: str, data=None, token: str | None = None):
        headers = {"SERVER_PORT": str(PRIVATE_PORT)}
        if token is not None:
            headers["HTTP_X_VAULT_TOKEN"] = token
        return self.client.get(url, data, **headers)

    def _ppost(self, url: str, data=None, token: str | None = None):
        headers = {"SERVER_PORT": str(PRIVATE_PORT)}
        if token is not None:
            headers["HTTP_X_VAULT_TOKEN"] = token
        return self.client.post(url, data or {}, format="json", **headers)

    def _create_vault_photo(self, name: str, content: bytes) -> VaultItem:
        item = VaultItem.objects.create(
            owner=self.user,
            name=name,
            media_type=VaultItem.PHOTO,
            size=len(content),
            source_path="",
        )
        storage.write_item(self.user.pk, item.stored_name, [content])
        return item

    def test_mih_matches_bruteforce_and_reduces_comparisons(self) -> None:
        rng = random.Random(20270102)
        candidates: list[tuple[int, str]] = []
        next_id = 1
        # 500 random 64-bit hashes
        for _ in range(500):
            h = rng.getrandbits(64)
            candidates.append((next_id, f"{h:016x}"))
            next_id += 1
        # Plant known near-duplicate pairs across distances 0..14 and a chain
        for dist in (0, 1, 4, 8, 10, 11, 12, 14):
            base = rng.getrandbits(64)
            neighbor = _flip_bits(base, rng, dist)
            candidates.append((next_id, f"{base:016x}"))
            candidates.append((next_id + 1, f"{neighbor:016x}"))
            next_id += 2
        # Transitive chain: a --(5)-- b --(5)-- c
        chain_a = rng.getrandbits(64)
        chain_b = _flip_bits(chain_a, rng, 5)
        chain_c = _flip_bits(chain_b, rng, 5)
        candidates.extend(
            [
                (next_id, f"{chain_a:016x}"),
                (next_id + 1, f"{chain_b:016x}"),
                (next_id + 2, f"{chain_c:016x}"),
            ]
        )

        n = len(candidates)
        brute_comparisons = n * (n - 1) // 2

        for threshold in (0, 4, 10, 14):
            with self.subTest(threshold=threshold):
                expected = _brute_force_clusters(candidates, threshold)
                mih_clusters, comparisons = sandbox_tools.cluster_visual_hashes(
                    candidates, threshold
                )
                self.assertEqual(_canonical_clusters(mih_clusters), expected)
                self.assertLess(comparisons, brute_comparisons // 5)

    def test_duplicates_incremental_phash_cache_and_snapshot_hit(self) -> None:
        a = self._create_vault_photo("a.jpg", b"a" * 101)
        b = self._create_vault_photo("b.jpg", b"b" * 102)
        c = self._create_vault_photo("c.jpg", b"c" * 103)
        d = self._create_vault_photo("d.jpg", b"d" * 104)

        hash_map = {
            str(a.stored_name): "0000000000000000",
            str(b.stored_name): "000000000000000f",  # dist 4 from a
            str(c.stored_name): "ffffffffffffffff",
            str(d.stored_name): "f0f0f0f0f0f0f0f0",
        }
        calls: list[str] = []

        def fake_phash(path: str) -> str:
            calls.append(path)
            for key, val in hash_map.items():
                if key in path:
                    return val
            return "0f0f0f0f0f0f0f0f"

        with patch.object(sandbox_tools, "calculate_perceptual_hash", side_effect=fake_phash):
            r1 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r1.status_code, 200, r1.content)
            body1 = r1.json()
            self.assertFalse(body1["scanning"])
            self.assertEqual(body1["total_candidates"], 4)
            self.assertEqual(body1["scanned_count"], 4)
            self.assertEqual(body1["total_groups"], 1)
            self.assertEqual(len(calls), 4)

            # Second request hits snapshot cache: zero pHash recomputations.
            calls.clear()
            r2 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r2.status_code, 200, r2.content)
            self.assertFalse(r2.json()["scanning"])
            self.assertEqual(r2.json()["total_groups"], 1)
            self.assertEqual(len(calls), 0)

            # Adding 1 new photo invalidates snapshot but reuses 4 cached pHashes.
            e = self._create_vault_photo("e.jpg", b"e" * 105)
            hash_map[str(e.stored_name)] = "fffffffffffffffe"  # dist 1 from c
            calls.clear()
            r3 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r3.status_code, 200, r3.content)
            body3 = r3.json()
            self.assertFalse(body3["scanning"])
            self.assertEqual(body3["total_groups"], 2)
            self.assertEqual(len(calls), 1)
            self.assertIn(str(e.stored_name), calls[0])

    def test_duplicates_async_enqueue_dedupes_and_populates_snapshot(self) -> None:
        items = [
            self._create_vault_photo(f"p{i}.jpg", bytes([i % 250]) * (120 + i))
            for i in range(35)
        ]
        # Make item 0 and item 1 visual duplicates; all others distinct.
        hashes: dict[str, str] = {}
        rng = random.Random(99)
        for idx, item in enumerate(items):
            if idx == 0:
                hashes[str(item.stored_name)] = "0000000000000000"
            elif idx == 1:
                hashes[str(item.stored_name)] = "0000000000000003"
            else:
                hashes[str(item.stored_name)] = f"{rng.getrandbits(64):016x}"

        def fake_phash(path: str) -> str:
            for key, val in hashes.items():
                if key in path:
                    return val
            return "123456789abcdef0"

        with patch.object(sandbox_tools, "calculate_perceptual_hash", side_effect=fake_phash) as mock_phash:
            # 35 unhashed photos > DUPLICATES_SYNC_UNHASHED_LIMIT (30) => async enqueue.
            r1 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r1.status_code, 200, r1.content)
            body1 = r1.json()
            self.assertTrue(body1["scanning"])
            self.assertEqual(body1["total_candidates"], 35)
            self.assertEqual(mock_phash.call_count, 0)
            self.assertEqual(LongRunningJob.objects.count(), 0)

            # Second request before task finishes dedupes in QueuedTask.
            r2 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r2.status_code, 200, r2.content)
            self.assertTrue(r2.json()["scanning"])
            self.assertEqual(mock_phash.call_count, 0)
            open_tasks = QueuedTask.objects.filter(
                dedupe_key=f"vault_duplicates:{self.user.pk}:t10_v1"
            )
            self.assertEqual(open_tasks.count(), 1)

            # Run background task directly -> populates snapshot & phash_cache.
            sandbox_tools.run_vault_duplicates_scan_task(self.user.pk, 10, True)
            self.assertEqual(mock_phash.call_count, 35)
            self.assertEqual(LongRunningJob.objects.count(), 0)

            # Next GET hits completed snapshot immediately without re-hashing.
            mock_phash.reset_mock()
            r3 = self._pget("/api/vault/duplicates/", {"threshold": 10}, token=self.token)
            self.assertEqual(r3.status_code, 200, r3.content)
            body3 = r3.json()
            self.assertFalse(body3["scanning"])
            self.assertEqual(body3["scanned_count"], 35)
            self.assertEqual(body3["total_candidates"], 35)
            self.assertGreaterEqual(body3["total_groups"], 1)
            self.assertEqual(mock_phash.call_count, 0)

    def test_ocr_and_review_hydrate_and_sign_only_requested_page(self) -> None:
        items = [
            self._create_vault_photo(f"doc_{i}.jpg", b"x" * (50 + i))
            for i in range(30)
        ]
        sandbox_tools.update_sandbox_meta_section(
            self.user.pk,
            "ocr",
            lambda s: s.update(
                {
                    str(item.pk): {
                        "text": f"perfmatch receipt #{idx}",
                        "scanned_at": "2027-01-02T12:00:00+08:00",
                    }
                    for idx, item in enumerate(items)
                }
            ),
        )
        sandbox_tools.update_sandbox_meta_section(
            self.user.pk,
            "review",
            lambda s: s.update(
                {
                    str(item.pk): {
                        "aigc_score": round(0.31 + idx * 0.02, 4),
                        "aigc_source": "visual",
                        "aigc_status": "pending",
                        "scanned_at": "2027-01-02T12:00:00+08:00",
                    }
                    for idx, item in enumerate(items)
                }
            ),
        )

        # OCR page 2 of size 5: only 5 items instantiated and signed.
        orig_init = VaultItem.__init__
        init_count = 0

        def counting_init(self_item, *args, **kwargs):
            nonlocal init_count
            init_count += 1
            return orig_init(self_item, *args, **kwargs)

        with (
            patch.object(vault_views, "item_payload", wraps=vault_views.item_payload) as mock_payload,
            patch.object(vault_media, "media_url", wraps=vault_media.media_url) as mock_media_url,
            patch.object(VaultItem, "__init__", counting_init),
        ):
            r_ocr = self._pget(
                "/api/vault/ocr/",
                {"q": "perfmatch", "page": 2, "page_size": 5},
                token=self.token,
            )
        self.assertEqual(r_ocr.status_code, 200, r_ocr.content)
        ocr_body = r_ocr.json()
        self.assertEqual(ocr_body["total"], 30)
        self.assertEqual(len(ocr_body["items"]), 5)
        self.assertTrue(ocr_body["has_more"])
        self.assertEqual(mock_payload.call_count, 5)
        self.assertEqual(init_count, 5)
        self.assertEqual(mock_media_url.call_count, 5)

        # Review page 2 of size 5: only 5 items instantiated and signed, sorted descending by score.
        init_count = 0
        with (
            patch.object(vault_views, "item_payload", wraps=vault_views.item_payload) as mock_payload,
            patch.object(vault_media, "media_url", wraps=vault_media.media_url) as mock_media_url,
            patch.object(VaultItem, "__init__", counting_init),
        ):
            r_rev = self._pget(
                "/api/vault/review/",
                {"status": "pending", "page": 2, "page_size": 5},
                token=self.token,
            )
        self.assertEqual(r_rev.status_code, 200, r_rev.content)
        rev_body = r_rev.json()
        self.assertEqual(rev_body["total"], 30)
        self.assertEqual(len(rev_body["items"]), 5)
        self.assertTrue(rev_body["has_more"])
        scores = [entry["aigc_score"] for entry in rev_body["items"]]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertEqual(mock_payload.call_count, 5)
        self.assertEqual(init_count, 5)
        self.assertEqual(mock_media_url.call_count, 5)

        # Last page reports has_more=False.
        r_last = self._pget(
            "/api/vault/review/",
            {"status": "pending", "page": 6, "page_size": 5},
            token=self.token,
        )
        self.assertEqual(r_last.status_code, 200)
        self.assertEqual(len(r_last.json()["items"]), 5)
        self.assertFalse(r_last.json()["has_more"])

        # Locking immediately revokes access to both list APIs and signed media URLs.
        signed_url = ocr_body["items"][0]["item"]["file_url"]
        lock_resp = self._ppost("/api/vault/lock/", {}, token=self.token)
        self.assertEqual(lock_resp.status_code, 204)
        self.assertEqual(self._pget("/api/vault/ocr/", token=self.token).status_code, 403)
        self.assertEqual(self._pget("/api/vault/review/", token=self.token).status_code, 403)
        self.assertEqual(self.client.get(signed_url, SERVER_PORT=str(PRIVATE_PORT)).status_code, 403)

    def test_metadata_cache_hit_invalidation_and_concurrent_section_writes(self) -> None:
        item = self._create_vault_photo("cached.jpg", b"z" * 80)
        sandbox_tools.update_sandbox_meta_section(
            self.user.pk,
            "ocr",
            lambda s: s.__setitem__(str(item.pk), {"text": "ALPHA", "scanned_at": "t1"}),
        )
        sandbox_tools.clear_sandbox_meta_cache(self.user.pk)

        with patch.object(sandbox_tools.json, "loads", wraps=json.loads) as mock_loads:
            r1 = sandbox_tools.list_vault_ocr(self.user, q="ALPHA")
            self.assertEqual(r1["total"], 1)
            self.assertEqual(mock_loads.call_count, 1)

            r2 = sandbox_tools.list_vault_ocr(self.user, q="ALPHA")
            self.assertEqual(r2["total"], 1)
            self.assertEqual(mock_loads.call_count, 1)

        # Updating metadata invalidates/refreshes cache immediately (even on coarse mtime).
        sandbox_tools.update_sandbox_meta_section(
            self.user.pk,
            "ocr",
            lambda s: s.__setitem__(str(item.pk), {"text": "BRAVO", "scanned_at": "t2"}),
        )
        self.assertEqual(sandbox_tools.list_vault_ocr(self.user, q="ALPHA")["total"], 0)
        self.assertEqual(sandbox_tools.list_vault_ocr(self.user, q="BRAVO")["total"], 1)

        # Concurrent writes across all 4 sections never lose or overwrite each other's keys.
        barrier = threading.Barrier(4)
        errors: list[Exception] = []
        per_section = 25

        def writer(section: str) -> None:
            try:
                barrier.wait()
                for i in range(per_section):
                    sandbox_tools.update_sandbox_meta_section(
                        self.user.pk,
                        section,
                        lambda s, idx=i, sec=section: s.__setitem__(
                            f"{sec}_{idx}", {"ok": True}
                        ),
                    )
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        threads = [
            threading.Thread(target=writer, args=(sec,))
            for sec in ("ocr", "review", "phash_cache", "duplicates_snapshot")
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        on_disk = json.loads(
            sandbox_tools._meta_path(self.user.pk).read_text(encoding="utf-8")
        )
        for sec in ("ocr", "review", "phash_cache", "duplicates_snapshot"):
            for i in range(per_section):
                self.assertIn(f"{sec}_{i}", on_disk[sec])
