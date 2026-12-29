"""Comprehensive tests for 1.9.0.15 Wave 1 face recognition & clustering refactor."""

from __future__ import annotations

import importlib
import json
import os
import uuid
from unittest.mock import patch

import numpy as np
from constance.test import override_config
from django.apps import apps as global_apps
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from api.faces import classify, extractor, video_faces
from api.faces.photo_faces import extract_faces
from api.faces.video_faces import FrameFace, distinct_people
from api.models import Face, LongRunningJob, Person, Photo, User
from api.models.cluster import unit_length
from api.runtime import sidecars
from api.tests.queue_recorder import QueueRecorder
from api.tests.utils import (
    create_test_cluster,
    create_test_face,
    create_test_person,
    create_test_photo,
    create_test_user,
)
from api.video import frames

migration_0294 = importlib.import_module(
    "api.migrations.0294_face_recognition_accuracy_defaults"
)


def _unit_hex(vec: np.ndarray) -> str:
    return unit_length(vec.astype(np.float64)).tobytes().hex()


def _basis_vec(dim: int, index: int, noise_seed: int | None = None, scale: float = 0.08) -> np.ndarray:
    vec = np.zeros(dim, dtype=np.float64)
    vec[index] = 1.0
    if noise_seed is not None:
        rng = np.random.RandomState(noise_seed)
        vec += rng.normal(0.0, scale, size=dim)
    return unit_length(vec)


class Migration0294DefaultsTest(TestCase):
    def test_upgrades_only_old_defaults_without_touching_custom_values(self) -> None:
        default_user = create_test_user()
        User.objects.filter(pk=default_user.pk).update(
            min_samples=1, cluster_selection_epsilon=0.95
        )
        custom_user = create_test_user()
        User.objects.filter(pk=custom_user.pk).update(
            min_samples=4, cluster_selection_epsilon=0.85
        )

        Constance = None
        for app_label in ("constance", "database"):
            try:
                Constance = global_apps.get_model(app_label, "Constance")
                break
            except LookupError:
                continue
        assert Constance is not None
        Constance.objects.filter(key="FACE_RECOGNITION_MODEL").delete()
        Constance.objects.create(
            key="FACE_RECOGNITION_MODEL", value=json.dumps("buffalo_sc")
        )

        migration_0294.upgrade_face_recognition_defaults(global_apps, None)

        default_user.refresh_from_db()
        custom_user.refresh_from_db()
        self.assertEqual(default_user.min_samples, 2)
        self.assertEqual(default_user.cluster_selection_epsilon, 0.0)
        self.assertEqual(custom_user.min_samples, 4)
        self.assertEqual(custom_user.cluster_selection_epsilon, 0.85)
        from constance.codecs import loads

        self.assertEqual(
            loads(Constance.objects.get(key="FACE_RECOGNITION_MODEL").value),
            "antelopev2",
        )


class Synthetic512ClusteringAndCalibrationTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.photo = create_test_photo(owner=self.user)

    def test_anti_chaining_purity_gate_splits_merged_people_and_drops_strangers(
        self,
    ) -> None:
        dim = 512
        # 3 distinct people in orthogonal subspaces + 2 bridge vectors + 1 stranger
        person_a = [_basis_vec(dim, 0, noise_seed=10 + i, scale=0.025) for i in range(4)]
        person_b = [_basis_vec(dim, 50, noise_seed=30 + i, scale=0.025) for i in range(4)]
        person_c = [_basis_vec(dim, 100, noise_seed=50 + i, scale=0.025) for i in range(3)]
        bridge_1 = unit_length(0.55 * person_a[0] + 0.45 * person_b[0])
        bridge_2 = unit_length(0.45 * person_a[1] + 0.55 * person_b[1])
        stranger = _basis_vec(dim, 200)

        a_faces = [
            create_test_face(photo=self.photo, encoding=_unit_hex(v)) for v in person_a
        ]
        b_faces = [
            create_test_face(photo=self.photo, encoding=_unit_hex(v)) for v in person_b
        ]
        c_faces = [
            create_test_face(photo=self.photo, encoding=_unit_hex(v)) for v in person_c
        ]
        bridge_faces = [
            create_test_face(photo=self.photo, encoding=_unit_hex(bridge_1)),
            create_test_face(photo=self.photo, encoding=_unit_hex(bridge_2)),
        ]
        stranger_face = create_test_face(
            photo=self.photo, encoding=_unit_hex(stranger)
        )

        # Force HDBSCAN to lump everyone into a single chained cluster 0 to stress-test
        # the post-HDBSCAN cosine purity gate and UPGMA splitter.
        total = len(a_faces) + len(b_faces) + len(c_faces) + len(bridge_faces) + 1
        fake_clt = type("FakeClt", (), {"fit": lambda s, x: None, "labels_": np.zeros(total, dtype=np.intp)})()
        with patch.object(classify, "make_hdbscan", return_value=fake_clt):
            classify.create_all_clusters(self.user)

        for f in a_faces + b_faces + c_faces + bridge_faces + [stranger_face]:
            f.refresh_from_db()

        a_clusters = {f.cluster_person_id for f in a_faces}
        b_clusters = {f.cluster_person_id for f in b_faces}
        c_clusters = {f.cluster_person_id for f in c_faces}
        self.assertEqual(len(a_clusters), 1)
        self.assertEqual(len(b_clusters), 1)
        self.assertEqual(len(c_clusters), 1)
        self.assertIsNotNone(next(iter(a_clusters)))
        self.assertIsNotNone(next(iter(b_clusters)))
        self.assertIsNotNone(next(iter(c_clusters)))
        self.assertEqual(len(a_clusters | b_clusters | c_clusters), 3)
        self.assertIsNone(stranger_face.cluster_person_id)

    def test_zero_named_people_calibrated_confidence_blocks_stranger_under_0_7(
        self,
    ) -> None:
        dim = 512
        anchor = _basis_vec(dim, 0)
        # Cluster with 2 faces of Person A (0 named people in library)
        cp = create_test_person(
            name="Unknown 1", kind=Person.KIND_CLUSTER, cluster_owner=self.user
        )
        cluster = create_test_cluster(
            owner=self.user,
            cluster_id=1,
            name="Cluster 1",
            person=cp,
            mean_face_encoding=_unit_hex(anchor),
        )
        # Same-person candidate: cosine ~0.60 with anchor
        same_vec = unit_length(0.60 * anchor + 0.80 * _basis_vec(dim, 5))
        # Stranger candidate: cosine ~0.35 with anchor (< 0.50)
        stranger_vec = unit_length(0.35 * anchor + 0.9367 * _basis_vec(dim, 10))
        same_face = create_test_face(
            photo=self.photo, encoding=_unit_hex(same_vec), cluster=cluster
        )
        stranger_face = create_test_face(
            photo=self.photo, encoding=_unit_hex(stranger_vec), cluster=cluster
        )

        job_id = str(uuid.uuid4())
        LongRunningJob.create_job(
            self.user, LongRunningJob.JOB_TRAIN_FACES, job_id=job_id
        )
        self.assertTrue(classify.train_faces(self.user, job_id))

        same_face.refresh_from_db()
        stranger_face.refresh_from_db()
        self.assertGreaterEqual(same_face.cluster_probability, 0.70)
        self.assertLess(stranger_face.cluster_probability, 0.70)

    def test_named_people_confidence_is_capped_by_cosine_calibration(self) -> None:
        dim = 512
        alice = create_test_person(name="Alice")
        bob = create_test_person(name="Bob")
        alice_vec = _basis_vec(dim, 0)
        bob_vec = _basis_vec(dim, 1)
        create_test_face(photo=self.photo, person=alice, encoding=_unit_hex(alice_vec))
        create_test_face(photo=self.photo, person=bob, encoding=_unit_hex(bob_vec))
        # Stranger with cosine 0.30 to Alice
        stranger_vec = unit_length(0.30 * alice_vec + 0.9539 * _basis_vec(dim, 20))
        stranger = create_test_face(photo=self.photo, encoding=_unit_hex(stranger_vec))

        job_id = str(uuid.uuid4())
        LongRunningJob.create_job(
            self.user, LongRunningJob.JOB_TRAIN_FACES, job_id=job_id
        )
        self.assertTrue(classify.train_faces(self.user, job_id))

        stranger.refresh_from_db()
        self.assertLess(stranger.classification_probability, 0.70)
        self.assertLess(stranger.cluster_probability, 0.70)


class RecognitionQualityGateTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.alice = create_test_person(name="Alice")
        self.photo = create_test_photo(owner=self.user)
        self.private_photo = create_test_photo(
            owner=self.user, out_of_library=True, hidden=True
        )
        self.enc = _unit_hex(_basis_vec(16, 0))

    def test_quality_gate_filters_bad_unnamed_keeps_beauty_legacy_and_named(self) -> None:
        low_det = create_test_face(
            photo=self.photo, encoding=self.enc, det_score=0.55, sharpness=40.0
        )
        blurry = create_test_face(
            photo=self.photo, encoding=self.enc, det_score=0.90, sharpness=5.0
        )
        side_yaw = create_test_face(
            photo=self.photo, encoding=self.enc, det_score=0.90, sharpness=40.0, pose_yaw=40.0
        )
        bad_pitch = create_test_face(
            photo=self.photo, encoding=self.enc, det_score=0.90, sharpness=40.0, pose_pitch=-25.0
        )
        private_face = create_test_face(
            photo=self.private_photo, encoding=self.enc, det_score=0.95, sharpness=50.0
        )
        beauty_soft = create_test_face(
            photo=self.photo, encoding=self.enc, det_score=0.80, sharpness=25.0, pose_yaw=10.0
        )
        legacy_null = create_test_face(
            photo=self.photo, encoding=self.enc
        )
        named_bad = create_test_face(
            photo=self.photo,
            person=self.alice,
            encoding=self.enc,
            det_score=0.30,
            sharpness=3.0,
            pose_yaw=55.0,
        )

        ids = set(
            Face.objects.owned_by(self.user)
            .for_recognition()
            .values_list("id", flat=True)
        )
        self.assertNotIn(low_det.id, ids)
        self.assertNotIn(blurry.id, ids)
        self.assertNotIn(side_yaw.id, ids)
        self.assertNotIn(bad_pitch.id, ids)
        self.assertNotIn(private_face.id, ids)
        self.assertIn(beauty_soft.id, ids)
        self.assertIn(legacy_null.id, ids)
        self.assertIn(named_bad.id, ids)


class VideoFrameDetoxTest(TestCase):
    def setUp(self) -> None:
        self.user = create_test_user()
        self.video = create_test_photo(
            owner=self.user, video=True, video_length="10.0"
        )
        path = self.video.thumbnail.thumbnail_big.path
        os.makedirs(os.path.dirname(path), exist_ok=True)
        Image.new("RGB", (320, 180), "white").save(path)
        self.addCleanup(os.remove, path)

    def test_detox_skips_low_det_blurry_and_extreme_pose_frames(self) -> None:
        with patch.object(
            extractor,
            "extract_from_face_service",
            return_value=[
                (10, 90, 90, 10, None, np.ones(8), 0.50, 0.0, 0.0),  # low det_score
                (10, 90, 90, 10, None, np.ones(8), 0.90, 32.0, 0.0),  # large yaw
                (10, 90, 90, 10, None, np.ones(8), 0.90, 0.0, 25.0),  # large pitch
            ],
        ):
            with patch.object(Image, "open") as open_img:
                open_img.return_value.__enter__.return_value.convert.return_value = (
                    Image.new("RGB", (320, 180), "gray")
                )
                self.assertEqual(
                    video_faces._faces_in_frame(self.video, 2.0, "/tmp/f.jpg"), []
                )

    def test_distinct_people_prefers_frontal_sharp_over_turned(self) -> None:
        vec = np.array([1.0, 0.0, 0.0, 0.0])
        turned = FrameFace(
            1.0,
            Image.new("RGB", (4, 4)),
            (0, 100, 100, 0),
            vec,
            sharpness=50.0,
            pose_yaw=20.0,
            pose_pitch=0.0,
        )
        frontal = FrameFace(
            3.0,
            Image.new("RGB", (4, 4)),
            (0, 80, 80, 0),
            vec,
            sharpness=45.0,
            pose_yaw=2.0,
            pose_pitch=1.0,
        )
        kept = distinct_people([turned, frontal], [])
        self.assertEqual([f.video_time for f in kept], [3.0])


@override_settings(FEATURE_FACE_DETECTION=True, FEATURE_FACE_CLUSTER=True)
class FaceRebuildEndpointTest(TestCase):
    def setUp(self) -> None:
        self.client = APIClient()
        self.admin = create_test_user(is_admin=True)
        self.regular = create_test_user(is_admin=False)
        self.alice = create_test_person(name="Alice")
        self.main_photo = create_test_photo(owner=self.admin)
        self.main_video = create_test_photo(
            owner=self.admin, video=True, video_length="10.0"
        )
        self.private_photo = create_test_photo(
            owner=self.admin, out_of_library=True, hidden=True
        )
        self.private_video = create_test_photo(
            owner=self.admin, video=True, video_length="10.0", out_of_library=True, hidden=True
        )
        self.enc = _unit_hex(_basis_vec(8, 0))

    def test_permissions_and_private_door_isolation(self) -> None:
        self.assertEqual(
            self.client.post("/api/windows/faces/rebuild/", {}, format="json").status_code,
            401,
        )
        self.client.force_authenticate(user=self.regular)
        self.assertEqual(
            self.client.post("/api/windows/faces/rebuild/", {}, format="json").status_code,
            403,
        )
        self.client.force_authenticate(user=self.admin)
        with patch("api.views.windows_faces.private_door_open", return_value=True):
            self.assertEqual(
                self.client.post("/api/windows/faces/rebuild/", {}, format="json").status_code,
                403,
            )

    @patch("api.views.windows_faces.missing_models_prerequisites", return_value=())
    @patch("api.jobs.store.add", new_callable=QueueRecorder)
    def test_rebuild_clears_main_preserves_names_handles_video_frames_and_ignores_private(
        self, run, _prereq
    ) -> None:
        main_named = create_test_face(
            photo=self.main_photo, person=self.alice, encoding=self.enc
        )
        main_unnamed = create_test_face(
            photo=self.main_photo, encoding=self.enc, unmatched_by="buffalo_sc"
        )
        video_unnamed_frame = create_test_face(
            photo=self.main_video, encoding=self.enc, video_time=2.5
        )
        video_named_frame = create_test_face(
            photo=self.main_video, person=self.alice, encoding=self.enc, video_time=3.5
        )
        priv_face = create_test_face(
            photo=self.private_photo, encoding=self.enc
        )
        priv_video_frame = create_test_face(
            photo=self.private_video, encoding=self.enc, video_time=2.5
        )

        priv_scanned_at = timezone.now()
        Photo.objects.filter(pk=self.private_video.pk).update(
            faces_scanned_at=priv_scanned_at
        )
        self.private_video.refresh_from_db()

        self.client.force_authenticate(user=self.admin)
        with self.captureOnCommitCallbacks(execute=True):
            res = self.client.post("/api/windows/faces/rebuild/", {}, format="json")

        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertTrue(body["status"])
        self.assertEqual(body["deleted_video_frame_faces"], 1)
        self.assertEqual(body["videos_marked_for_rescan"], 1)
        self.assertEqual(body["preserved_named_faces"], 2)
        self.assertEqual(len(body["job_ids"]), 3)

        main_named.refresh_from_db()
        main_unnamed.refresh_from_db()
        video_named_frame.refresh_from_db()
        self.main_video.refresh_from_db()
        priv_face.refresh_from_db()
        priv_video_frame.refresh_from_db()
        self.private_video.refresh_from_db()

        self.assertEqual(main_named.person_id, self.alice.id)
        self.assertEqual(main_named.encoding, "")
        self.assertEqual(main_unnamed.encoding, "")
        self.assertEqual(main_unnamed.unmatched_by, "")
        self.assertFalse(Face.objects.filter(pk=video_unnamed_frame.pk).exists())
        self.assertEqual(video_named_frame.person_id, self.alice.id)
        self.assertEqual(video_named_frame.encoding, "")
        self.assertIsNone(self.main_video.faces_scanned_at)

        # Private space untouched
        self.assertEqual(priv_face.encoding, self.enc)
        self.assertEqual(priv_video_frame.encoding, self.enc)
        self.assertEqual(self.private_video.faces_scanned_at, priv_scanned_at)
        self.assertEqual(run.call_count, 3)

    def test_named_video_frame_reencodes_without_duplicate_or_orphan(self) -> None:
        path = self.main_video.thumbnail.thumbnail_big.path
        os.makedirs(os.path.dirname(path), exist_ok=True)
        Image.new("RGB", (320, 180), "white").save(path)
        self.addCleanup(os.remove, path)

        named_frame = create_test_face(
            photo=self.main_video,
            person=self.alice,
            encoding="",
            video_time=3.5,
            location_top=20,
            location_right=120,
            location_bottom=100,
            location_left=40,
        )
        Photo.objects.filter(pk=self.main_video.pk).update(faces_scanned_at=None)

        new_vec = _basis_vec(8, 3)

        def fake_grab(input_path, seconds, output_path, transfer=None):
            img = Image.new("L", (320, 180), 0)
            for x in range(0, 320, 8):
                img.paste(255, (x, 0, x + 4, 180))
            img.convert("RGB").save(output_path)

        with (
            patch.object(frames, "grab_frame", side_effect=fake_grab),
            patch.object(extractor, "extract_from_exif", return_value=None),
            patch.object(extractor, "extract_from_face_service", return_value=[]),
            patch.object(video_faces, "get_face_encodings", return_value=[new_vec]),
            patch.object(sidecars.http, "post"),
        ):
            extract_faces(Photo.objects.get(pk=self.main_video.pk))

        named_frame.refresh_from_db()
        self.assertEqual(named_frame.person_id, self.alice.id)
        self.assertTrue(named_frame.encoding)
        self.assertEqual(
            Face.objects.filter(photo=self.main_video, video_time=3.5).count(), 1
        )

    @override_config(FACE_RECOGNITION_MODEL="buffalo_sc")
    @patch("api.views.site_settings.do_all_models_exist", return_value=True)
    def test_site_settings_returns_needs_face_rebuild_when_model_changes(
        self, _mock_models
    ) -> None:
        self.client.force_authenticate(user=self.admin)
        changed = self.client.post(
            "/api/sitesettings",
            data={"face_recognition_model": "antelopev2"},
            format="json",
        )
        self.assertEqual(changed.status_code, 200)
        self.assertTrue(changed.json().get("needs_face_rebuild"))

        same = self.client.post(
            "/api/sitesettings",
            data={"face_recognition_model": "antelopev2"},
            format="json",
        )
        self.assertEqual(same.status_code, 200)
        self.assertNotIn("needs_face_rebuild", same.json())
