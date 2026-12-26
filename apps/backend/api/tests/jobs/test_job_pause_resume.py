from __future__ import annotations

import uuid
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from api.directory_watcher import file_handlers, processing_jobs
from api.drf.exceptions import JobAlreadyRunning
from api.faces import classify
from api.jobs import queue, store, worker
from api.models import CountedJobItem, Face, LongRunningJob, Person, Photo
from api.models.cluster import Cluster
from api.models.long_running_job import JobPausedError
from api.models.task_queue import PAUSED, QUEUED, RUNNING, QueuedTask
from api.tests.utils import create_test_photo, create_test_user
from api.vault.models import VaultSpace


class JobPauseResumeAPITest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.other = create_test_user()
        self.staff = create_test_user(is_staff=True, is_superuser=True)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_pause_and_resume_endpoints_and_concurrency_guards(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_SCAN_PHOTOS,
            start_now=True,
        )
        t1 = store.add(
            file_handlers.handle_new_image,
            (self.user, "/tmp/a.jpg", job.job_id),
        )
        assert t1 is not None

        res = self.client.post(f"/api/jobs/{job.id}/pause/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data["job"]["paused"])
        self.assertFalse(res.data["job"]["can_pause"])
        self.assertTrue(res.data["job"]["can_resume"])
        t1.refresh_from_db()
        self.assertEqual(t1.status, PAUSED)

        # Double pause is rejected cleanly with 409
        res2 = self.client.post(f"/api/jobs/{job.id}/pause/")
        self.assertEqual(res2.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(res2.data["errors"][0]["code"], "job_already_paused")

        # Duplicate exclusive job start while paused is refused
        with self.assertRaises(JobAlreadyRunning):
            queue.enqueue_job(
                self.user,
                LongRunningJob.JOB_SCAN_PHOTOS,
                processing_jobs.generate_ocr,
                self.user,
            )

        # Resume moves tasks back to QUEUED without duplicating tasks
        res3 = self.client.post(f"/api/jobs/{job.id}/resume/")
        self.assertEqual(res3.status_code, status.HTTP_200_OK)
        self.assertFalse(res3.data["job"]["paused"])
        self.assertTrue(res3.data["job"]["can_pause"])
        self.assertFalse(res3.data["job"]["can_resume"])
        t1.refresh_from_db()
        self.assertEqual(t1.status, QUEUED)
        self.assertEqual(QueuedTask.objects.of_job(job.job_id).count(), 1)

        # Double resume is rejected cleanly with 409
        res4 = self.client.post(f"/api/jobs/{job.id}/resume/")
        self.assertEqual(res4.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(res4.data["errors"][0]["code"], "job_not_paused")

    def test_auth_user_isolation_and_private_door_isolation(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_GENERATE_OCR,
            start_now=True,
        )
        anon = APIClient()
        self.assertEqual(
            anon.post(f"/api/jobs/{job.id}/pause/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

        other_client = APIClient()
        other_client.force_authenticate(user=self.other)
        self.assertEqual(
            other_client.post(f"/api/jobs/{job.id}/pause/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # 8001 PrivateDoorMiddleware blocks unlocked requests to pause/resume
        VaultSpace.objects.create(user=self.user, passphrase_hash="hash")
        with override_settings(PRIVATE_DOOR_PORT=8001):
            locked_res = self.client.post(
                f"/api/jobs/{job.id}/pause/",
                SERVER_PORT="8001",
            )
            self.assertEqual(locked_res.status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(locked_res.json()["errors"][0]["code"], "vault_locked")

    def test_queue_availability_exposes_paused_job_only_to_owner_or_staff(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_SCAN_PHOTOS,
            start_now=True,
        )
        job.update_progress(current=3, target=10)
        job.pause()

        res_owner = self.client.get("/api/rqavailable/")
        self.assertEqual(res_owner.status_code, status.HTTP_200_OK)
        self.assertTrue(res_owner.data["queue_can_accept_job"])
        self.assertIsNotNone(res_owner.data["job_detail"])
        self.assertTrue(res_owner.data["job_detail"]["paused"])
        self.assertEqual(res_owner.data["job_detail"]["progress_current"], 3)

        other_client = APIClient()
        other_client.force_authenticate(user=self.other)
        res_other = other_client.get("/api/rqavailable/")
        self.assertEqual(res_other.status_code, status.HTTP_200_OK)
        self.assertIsNone(res_other.data["job_detail"])

        staff_client = APIClient()
        staff_client.force_authenticate(user=self.staff)
        res_staff = staff_client.get("/api/rqavailable/")
        self.assertEqual(res_staff.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(res_staff.data["job_detail"])


class JobPauseResumePipelinesTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()

    def test_scan_photos_item_boundary_pause_and_resume_no_duplicate(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_SCAN_PHOTOS,
            start_now=True,
        )
        job.update_progress(current=0, target=2)
        t1 = store.add(
            file_handlers.handle_new_image,
            (self.user, "/tmp/p1.jpg", job.job_id),
        )
        t2 = store.add(
            file_handlers.handle_new_image,
            (self.user, "/tmp/p2.jpg", job.job_id),
        )
        assert t1 is not None and t2 is not None

        processed: list[str] = []

        def fake_create_new_image(user, path):
            processed.append(path)
            if len(processed) == 1:
                job.pause()
                queue.pause_queued_tasks(job.job_id)
            return None

        with patch.object(file_handlers, "create_new_image", side_effect=fake_create_new_image):
            claimed1 = store.claim("w:0:1", ["default"])
            assert claimed1 is not None
            worker.run_task(claimed1)

            # Second task is PAUSED, so claim returns None
            self.assertIsNone(store.claim("w:0:1", ["default"]))
            job.refresh_from_db()
            self.assertTrue(job.paused)
            self.assertEqual(job.progress_current, 1)

            # Resume and run remaining task
            job.resume()
            queue.resume_queued_tasks(job.job_id)
            claimed2 = store.claim("w:0:1", ["default"])
            assert claimed2 is not None
            worker.run_task(claimed2)

        self.assertEqual(processed, ["/tmp/p1.jpg", "/tmp/p2.jpg"])
        job.refresh_from_db()
        self.assertTrue(job.finished)
        self.assertFalse(job.paused)
        self.assertEqual(job.progress_current, 2)

    def test_ocr_item_boundary_pause_and_resume_no_duplicate(self) -> None:
        p1 = create_test_photo(owner=self.user)
        p2 = create_test_photo(owner=self.user)
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_GENERATE_OCR,
            start_now=True,
        )
        job.update_progress(current=0, target=2)
        store.add(processing_jobs.generate_ocr_job, (p1.pk, job.job_id))
        store.add(processing_jobs.generate_ocr_job, (p2.pk, job.job_id))

        seen: list[uuid.UUID] = []

        def fake_ocr(photo, jid):
            seen.append(photo.pk)
            if len(seen) == 1:
                job.pause()
                queue.pause_queued_tasks(job.job_id)

        with patch.object(processing_jobs, "_run_ocr_for_photo", side_effect=fake_ocr):
            c1 = store.claim("w:0:1", ["default"])
            assert c1 is not None
            worker.run_task(c1)

            self.assertIsNone(store.claim("w:0:1", ["default"]))
            job.refresh_from_db()
            self.assertTrue(job.paused)
            self.assertEqual(job.progress_current, 1)

            job.resume()
            queue.resume_queued_tasks(job.job_id)
            c2 = store.claim("w:0:1", ["default"])
            assert c2 is not None
            worker.run_task(c2)

        self.assertEqual(seen, [p1.pk, p2.pk])
        job.refresh_from_db()
        self.assertTrue(job.finished)
        self.assertEqual(job.progress_current, 2)

    def test_scan_faces_chunk_pause_and_resume_skips_counted(self) -> None:
        p1 = create_test_photo(owner=self.user)
        p2 = create_test_photo(owner=self.user)
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_SCAN_FACES,
            start_now=True,
        )
        job.update_progress(current=0, target=2)
        queue.enqueue_group(
            job.job_id,
            [
                queue.Task(
                    processing_jobs.scan_faces_chunk,
                    (job.job_id, [str(p1.pk), str(p2.pk)], 0, True),
                )
            ],
            then=queue.Task(processing_jobs.finish_face_scan, (self.user, job.job_id)),
            queue="heavy",
        )

        extracted: list[uuid.UUID] = []

        def fake_extract(photo):
            extracted.append(photo.pk)
            if len(extracted) == 1:
                job.pause()

        with (
            patch.object(processing_jobs, "feature_enabled", return_value=True),
            patch.object(processing_jobs, "extract_faces", side_effect=fake_extract),
            patch.object(
                processing_jobs.Photo.objects,
                "owned_by",
                return_value=Photo.objects.filter(pk__in=[p1.pk, p2.pk]),
            ),
        ):
            # Override _FACE_SCANNABLE check via in_bulk on Photo
            with patch.object(
                Photo.objects,
                "owned_by",
                return_value=Photo.objects.filter(pk__in=[p1.pk, p2.pk]),
            ):
                pass

        # Test directly with in_bulk patched on the scannable queryset
        with (
            patch.object(processing_jobs, "feature_enabled", return_value=True),
            patch.object(processing_jobs, "extract_faces", side_effect=fake_extract),
            patch.object(processing_jobs, "_FACE_SCANNABLE", processing_jobs.Q()),
        ):
            t1 = store.claim("w:0:1", ["heavy"])
            assert t1 is not None
            worker.run_task(t1)

            job.refresh_from_db()
            self.assertTrue(job.paused)
            self.assertEqual(job.progress_current, 1)
            self.assertEqual(CountedJobItem.objects.filter(job_id=job.job_id).count(), 1)

            job.resume()
            queue.resume_queued_tasks(job.job_id)
            t2 = store.claim("w:0:1", ["heavy"])
            assert t2 is not None
            worker.run_task(t2)

        self.assertEqual(extracted, [p1.pk, p2.pk])
        job.refresh_from_db()
        self.assertEqual(job.progress_current, 2)
        self.assertTrue(job.finished)

    def test_train_faces_checkpoint_pause_and_resume_skips_completed_pages(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_TRAIN_FACES,
            start_now=False,
        )
        person = Person.objects.create(name="Alice", kind=Person.KIND_USER)
        unknown_cluster = Cluster.objects.create(owner=self.user, cluster_id=-1)
        p1 = create_test_photo(owner=self.user)
        p2 = create_test_photo(owner=self.user)
        f1 = Face.objects.create(
            photo=p1,
            encoding="00" * 16,
            location_top=0,
            location_bottom=10,
            location_left=0,
            location_right=10,
            image="f1.jpg",
        )
        f2 = Face.objects.create(
            photo=p2,
            encoding="00" * 16,
            location_top=0,
            location_bottom=10,
            location_left=0,
            location_right=10,
            image="f2.jpg",
        )

        classified_batches: list[list[int]] = []

        def fake_classify(classifiers, encodings, ids, lrj, target_count, progress_offset=0):
            classified_batches.append(list(ids))
            if len(classified_batches) == 1:
                lrj.pause()

        fake_known_rows = classify._EncodingRows(1)
        fake_known_rows.add(999, classify.np.ones(2), key=person.pk)
        pages = [
            ([classify.np.ones(2)], [f1.pk]),
            ([classify.np.ones(2)], [f2.pk]),
        ]

        def fake_unlabelled_pages(user, dimension, after=0):
            for enc, ids in pages:
                if ids[-1] > after:
                    yield enc, ids

        with (
            patch.object(classify, "known_encodings", return_value=(fake_known_rows, 1)),
            patch.object(classify, "fit_person_classifier", return_value=object()),
            patch.object(classify, "fit_mlp", return_value=object()),
            patch.object(classify, "get_unknown_cluster", return_value=unknown_cluster),
            patch.object(classify, "birth_dates_of", return_value={}),
            patch.object(classify, "unlabelled_pages", side_effect=fake_unlabelled_pages),
            patch.object(classify, "classify_face_page", side_effect=fake_classify),
        ):
            with self.assertRaises(JobPausedError):
                classify.train_faces(self.user, job.job_id)

            job.refresh_from_db()
            self.assertTrue(job.paused)
            self.assertEqual(job.get_checkpoint()["last_face_id"], f1.pk)
            self.assertEqual(job.progress_current, 1)

            job.resume(mark_resuming=True)
            ok = classify.train_faces(self.user, job.job_id)
            self.assertTrue(ok)

        self.assertEqual(classified_batches, [[f1.pk], [f2.pk]])
        job.refresh_from_db()
        self.assertTrue(job.finished)
        self.assertFalse(job.paused)
        self.assertEqual(job.progress_current, 2)

    def test_restart_boundary_and_stuck_cleanup_safety(self) -> None:
        job = LongRunningJob.create_job(
            user=self.user,
            job_type=LongRunningJob.JOB_SCAN_PHOTOS,
            start_now=True,
        )
        job.last_progress_at = timezone.now() - timedelta(hours=72)
        job.save(update_fields=["last_progress_at"])
        job.pause()

        # cleanup_stuck_jobs must never fail a paused job
        self.assertEqual(LongRunningJob.cleanup_stuck_jobs(hours=1), 0)
        job.refresh_from_db()
        self.assertFalse(job.finished)
        self.assertTrue(job.paused)

        # An expired RUNNING task belonging to a paused job parks into PAUSED on restart/lease expiry
        task = QueuedTask.objects.create(
            func="api.directory_watcher.file_handlers.handle_new_image",
            args=[],
            kwargs={},
            status=RUNNING,
            worker="dead-worker",
            lease_until=timezone.now() - timedelta(minutes=5),
            job_id=job.job_id,
            attempts=1,
        )
        self.assertEqual(store.requeue_expired(), 1)
        task.refresh_from_db()
        self.assertEqual(task.status, PAUSED)
        self.assertEqual(task.worker, "")
        self.assertEqual(task.attempts, 0)
