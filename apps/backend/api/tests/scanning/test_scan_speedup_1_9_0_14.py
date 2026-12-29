from __future__ import annotations

import datetime
import hashlib
import os
import tempfile
import threading
from pathlib import Path
from unittest import mock

import pyvips
from constance.test import override_config
from django.test import TestCase, override_settings
from django.utils import timezone

from api.directory_watcher import file_handlers, ingest_mode, scan_jobs
from api.models import FileCopy, Photo, QueuedTask, Thumbnail
from api.photos import media_files
from api.runtime.features import forget_site_switches
from api.tests.photos.static_thumbnails import fake_clip
from api.tests.utils import create_test_file, create_test_photo, create_test_user
from api.thumbnails import animated_previews, render


class LargeFileHashBufferAndLockTests(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name)

    def test_buffer_size_is_4_mib_and_md5_matches_for_small_and_large_files(self) -> None:
        self.assertEqual(media_files.BUFFER_SIZE, 4 * 1024 * 1024)

        small_path = self.root / "small.bin"
        large_path = self.root / "large.bin"
        copy_path = self.root / "large-copy.bin"
        small_bytes = b"small-payload"
        large_bytes = b"0123456789abcdef" * 16
        small_path.write_bytes(small_bytes)
        large_path.write_bytes(large_bytes)
        copy_path.write_bytes(large_bytes)

        expected_small = hashlib.md5(small_bytes).hexdigest() + str(self.user.id)
        expected_large = hashlib.md5(large_bytes).hexdigest() + str(self.user.id)

        with mock.patch.object(media_files, "LARGE_FILE_HASH_THRESHOLD", 64):
            self.assertEqual(
                media_files.calculate_hash(self.user, str(small_path)), expected_small
            )
            self.assertEqual(
                media_files.calculate_hash(self.user, str(large_path)), expected_large
            )
            first = media_files.get_or_create_file(str(large_path), self.user)
            second = media_files.get_or_create_file(str(copy_path), self.user)

        self.assertEqual(first.pk, second.pk)
        self.assertTrue(FileCopy.objects.filter(path=str(copy_path), file=first).exists())

    def test_large_file_uses_temp_lock_releases_on_error_and_small_file_does_not_lock(
        self,
    ) -> None:
        lock_path = Path(media_files._large_file_hash_lock_path())
        self.assertEqual(lock_path.parent, Path(tempfile.gettempdir()))
        self.assertFalse(str(lock_path).startswith(str(self.root)))

        large_path = self.root / "big.mov"
        small_path = self.root / "tiny.jpg"
        large_bytes = b"L" * 128
        small_bytes = b"S" * 16
        large_path.write_bytes(large_bytes)
        small_path.write_bytes(small_bytes)

        with mock.patch.object(media_files, "LARGE_FILE_HASH_THRESHOLD", 64):
            # Small file hashes without waiting even while the large-file lock is held.
            with media_files._large_file_hash_lock():
                small_hash = media_files.calculate_hash(self.user, str(small_path))
                self.assertEqual(
                    small_hash, hashlib.md5(small_bytes).hexdigest() + str(self.user.id)
                )

                result: list[str] = []
                errors: list[BaseException] = []

                def worker() -> None:
                    try:
                        result.append(media_files.calculate_hash(self.user, str(large_path)))
                    except BaseException as exc:  # pragma: no cover - assertion below
                        errors.append(exc)

                t = threading.Thread(target=worker)
                t.start()
                t.join(0.2)
                self.assertTrue(t.is_alive(), "large file should wait for lock")

            t.join(2.0)
            self.assertFalse(t.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(
                result, [hashlib.md5(large_bytes).hexdigest() + str(self.user.id)]
            )

            # Exception inside _hash_file must still release the lock reliably.
            with mock.patch.object(
                media_files, "_hash_file", side_effect=RuntimeError("read boom")
            ):
                with self.assertRaises(RuntimeError):
                    media_files.calculate_hash(self.user, str(large_path))

            self.assertEqual(
                media_files.calculate_hash(self.user, str(large_path)),
                hashlib.md5(large_bytes).hexdigest() + str(self.user.id),
            )


class DeferredVideoPreviewScanAndBackfillTests(TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.media_root = self.temp_dir.name
        settings_overrider = override_settings(MEDIA_ROOT=self.media_root)
        settings_overrider.enable()
        self.addCleanup(settings_overrider.disable)
        for directory in (
            "thumbnails_big",
            "square_thumbnails",
            "square_thumbnails_250",
            "thumbnails_staged",
        ):
            os.makedirs(os.path.join(self.media_root, directory), exist_ok=True)
        forget_site_switches()
        self.addCleanup(forget_site_switches)
        self.user = create_test_user()
        self.user.scan_directory = self.media_root
        self.user.save(update_fields=["scan_directory"])

    def _write_fake_video_frame(
        self,
        input_path: str,
        output_path: str,
        hash: str,
        file_type: str = ".webp",
        transfer: str | None = None,
        *,
        seconds: float = 0.0,
    ) -> None:
        target = os.path.join(self.media_root, output_path, hash + file_type)
        pyvips.Image.black(1200, 900).write_to_file(target)

    def test_video_scan_generates_big_still_grid_and_aspect_ratio_but_defers_clip(
        self,
    ) -> None:
        video_file_path = os.path.join(self.media_root, "clip.mp4")
        Path(video_file_path).write_bytes(b"fake-video-bytes")
        main_file = create_test_file(path=video_file_path, file_type=2)
        photo = create_test_photo(owner=self.user, video=True, main_file=main_file)
        Thumbnail.objects.filter(photo=photo).delete()

        with (
            mock.patch.object(file_handlers.color, "apply_probe", return_value=None),
            mock.patch.object(
                render,
                "create_thumbnail_for_video",
                side_effect=self._write_fake_video_frame,
            ),
            mock.patch.object(
                render, "create_animated_thumbnail", side_effect=fake_clip
            ) as animated_mock,
            mock.patch("api.metadata.photo_reader.extract_exif_data"),
            mock.patch.object(file_handlers, "extract_date_time"),
            mock.patch("api.classification.screenshots.classify", return_value=False),
            mock.patch.object(file_handlers, "rebuild_search_text"),
            self.captureOnCommitCallbacks(execute=True),
        ):
            file_handlers._process_photo(
                photo, video_file_path, None, datetime.datetime.now()
            )

        animated_mock.assert_not_called()
        thumb = Thumbnail.objects.get(photo=photo)
        self.assertTrue(thumb.video_poster)
        self.assertEqual(thumb.aspect_ratio, 1.33)
        self.assertTrue(thumb.square_thumbnail.name.endswith(".webp"))
        self.assertTrue(thumb.square_thumbnail_250.name.endswith(".webp"))
        self.assertTrue(
            os.path.exists(
                os.path.join(self.media_root, "thumbnails_big", photo.image_hash + ".webp")
            )
        )
        self.assertTrue(
            os.path.exists(
                os.path.join(
                    self.media_root, "square_thumbnails", photo.image_hash + ".webp"
                )
            )
        )
        self.assertTrue(
            os.path.exists(
                os.path.join(
                    self.media_root, "square_thumbnails_250", photo.image_hash + ".webp"
                )
            )
        )
        self.assertFalse(
            os.path.exists(
                os.path.join(
                    self.media_root, "square_thumbnails", photo.image_hash + ".mp4"
                )
            )
        )

        # Direct render.generate_thumbnail without defer_animated still produces mp4.
        with (
            mock.patch.object(
                render, "create_animated_thumbnail", side_effect=fake_clip
            ) as animated_direct,
            self.captureOnCommitCallbacks(execute=True),
        ):
            render.generate_thumbnail(thumb)
        animated_direct.assert_called_once()
        thumb.refresh_from_db()
        self.assertTrue(thumb.square_thumbnail.name.endswith(".mp4"))

        # Rescanning an already-animated video with defer_animated=True keeps its clip.
        with (
            mock.patch.object(render, "create_animated_thumbnail") as animated_rescan,
            self.captureOnCommitCallbacks(execute=True),
        ):
            render.generate_thumbnail(thumb, defer_animated=True)
        animated_rescan.assert_not_called()
        thumb.refresh_from_db()
        self.assertTrue(thumb.square_thumbnail.name.endswith(".mp4"))
        self.assertTrue(
            os.path.exists(
                os.path.join(
                    self.media_root, "square_thumbnails", photo.image_hash + ".mp4"
                )
            )
        )

    def _make_deferred_video(self, **photo_kwargs: object) -> Photo:
        path = os.path.join(
            self.media_root, f"vid-{len(os.listdir(self.media_root))}.mp4"
        )
        Path(path).write_bytes(b"video")
        main_file = create_test_file(path=path, file_type=2)
        photo = create_test_photo(
            owner=self.user, video=True, main_file=main_file, **photo_kwargs
        )
        self._write_fake_video_frame(path, "thumbnails_big", photo.image_hash, ".webp")
        with (
            mock.patch.object(
                render,
                "create_thumbnail_for_video",
                side_effect=self._write_fake_video_frame,
            ),
            self.captureOnCommitCallbacks(execute=True),
        ):
            render.generate_thumbnail(photo.thumbnail, defer_animated=True)
        return photo

    def test_backfill_respects_isolation_dedupe_and_fast_ingest_linkage(self) -> None:
        library_video = self._make_deferred_video()
        vault_video = self._make_deferred_video(out_of_library=True, hidden=True)
        hidden_video = self._make_deferred_video(hidden=True)
        trashed_video = self._make_deferred_video(in_trashcan=True)
        removed_video = self._make_deferred_video(removed=True)

        self.assertEqual(
            list(animated_previews.videos_missing_animated_previews(self.user)),
            [library_video],
        )

        # Dedupe key and negative priority on enqueue.
        self.assertTrue(animated_previews.enqueue_video_animated_previews_backfill(self.user))
        self.assertFalse(
            animated_previews.enqueue_video_animated_previews_backfill(self.user)
        )
        key = animated_previews.video_preview_backfill_key(self.user)
        tasks = QueuedTask.objects.open().filter(dedupe_key=key)
        self.assertEqual(tasks.count(), 1)
        self.assertEqual(tasks.first().priority, animated_previews.VIDEO_PREVIEW_BACKFILL_PRIORITY)
        self.assertLess(tasks.first().priority, 0)

        # Execute backfill and verify only normal library video gets an mp4 clip.
        with (
            mock.patch.object(
                render, "create_animated_thumbnail", side_effect=fake_clip
            ),
            self.captureOnCommitCallbacks(execute=True),
        ):
            summary = animated_previews.backfill_video_animated_previews(self.user)
        self.assertEqual(summary, {"generated": 1, "skipped": 0, "failed": 0})

        library_video.thumbnail.refresh_from_db()
        self.assertTrue(library_video.thumbnail.square_thumbnail.name.endswith(".mp4"))
        for isolated in (vault_video, hidden_video, trashed_video, removed_video):
            isolated.thumbnail.refresh_from_db()
            self.assertFalse(isolated.thumbnail.square_thumbnail.name.endswith(".mp4"))
            self.assertFalse(
                os.path.exists(
                    os.path.join(
                        self.media_root,
                        "square_thumbnails",
                        isolated.image_hash + ".mp4",
                    )
                )
            )

        # Create another deferred video to test FAST_INGEST_ONLY linkage.
        QueuedTask.objects.all().delete()
        self._make_deferred_video()

        with (
            override_config(FAST_INGEST_ONLY=True),
            mock.patch.object(scan_jobs, "enqueue_followup"),
        ):
            scan_jobs._queue_followup_jobs(self.user, full_scan=False, scan_missing=False)
        self.assertFalse(QueuedTask.objects.open().filter(dedupe_key=key).exists())

        # Manual backfill ("立即补齐") queues it when FAST_INGEST_ONLY is True.
        with mock.patch(
            "api.directory_watcher.ingest_mode.semantic_shares_tagger", return_value=False
        ):
            res = ingest_mode.enqueue_ai_backfill(self.user, include_video_probe=False)
        self.assertIn("video_previews", res["queued"])
        self.assertGreaterEqual(res["total_queued"], 1)
        self.assertTrue(QueuedTask.objects.open().filter(dedupe_key=key).exists())

        # Second call dedupes it into skipped.
        with mock.patch(
            "api.directory_watcher.ingest_mode.semantic_shares_tagger", return_value=False
        ):
            res2 = ingest_mode.enqueue_ai_backfill(self.user, include_video_probe=False)
        self.assertIn("video_previews", res2["skipped"])
        self.assertEqual(res2["total_queued"], 0)

        # Scheduled late-night backfill also enqueues it when enabled.
        QueuedTask.objects.all().delete()
        when = datetime.datetime(2026, 12, 29, 3, 0, tzinfo=datetime.UTC)
        with (
            override_config(AI_ENRICH_SCHEDULE_ENABLED=True, AI_ENRICH_LAST_RUN_DATE=""),
            mock.patch(
                "api.directory_watcher.ingest_mode.semantic_shares_tagger",
                return_value=False,
            ),
        ):
            sched = ingest_mode.scheduled_ai_backfill(when)
        self.assertTrue(sched["ran"])
        self.assertIn(self.user.pk, sched["queued_users"])
        self.assertTrue(QueuedTask.objects.open().filter(dedupe_key=key).exists())

        # Default mode (FAST_INGEST_ONLY=False) auto-queues on scan completion.
        QueuedTask.objects.all().delete()
        with (
            override_config(FAST_INGEST_ONLY=False),
            override_settings(
                FEATURE_SCENE_CLASSIFICATION=False,
                FEATURE_REVERSE_GEOCODING=False,
                FEATURE_FACE_DETECTION=False,
            ),
            mock.patch.object(scan_jobs, "enqueue_followup"),
            mock.patch.object(scan_jobs, "enqueue_chain"),
        ):
            scan_jobs._queue_followup_jobs(self.user, full_scan=False, scan_missing=False)
        self.assertTrue(QueuedTask.objects.open().filter(dedupe_key=key).exists())
