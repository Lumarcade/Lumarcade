"""Windows-only face recognition vector rebuild endpoint."""

from __future__ import annotations

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.directory_watcher.processing_jobs import generate_face_embeddings, scan_faces
from api.drf.request_user import request_user
from api.faces.classify import cluster_all_faces
from api.jobs.queue import JobStep
from api.jobs.start import enqueue_for_request
from api.models import Face, LongRunningJob, Photo
from api.models.scopes import private_door_open
from api.runtime.features import feature_enabled
from api.runtime.ml_models import missing_models_prerequisites
from api.serializers.windows import FaceRebuildResponse


class FaceRebuildView(APIView):
    """Clear old main-library face embeddings and re-run extraction & clustering."""

    permission_classes = (IsAuthenticated, IsAdminUser)

    @extend_schema(request=None, responses=FaceRebuildResponse)
    def post(self, request: Request) -> Response:
        if private_door_open():
            return Response(
                {"detail": "Not available in private space."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if not feature_enabled("FACE_DETECTION"):
            raise PermissionDenied("Face detection is disabled")

        user = request_user(request)
        with transaction.atomic():
            main_faces = Face.objects.filter(
                photo__owner=user, photo__out_of_library=False
            )
            preserved_named_faces = main_faces.filter(
                deleted=False, person__isnull=False
            ).count()

            cleared_first_frame = main_faces.filter(
                deleted=False, video_time__isnull=True
            ).update(
                encoding="",
                unmatched_by="",
                cluster=None,
                cluster_person=None,
                cluster_probability=0.0,
                classification_person=None,
                classification_probability=0.0,
            )

            unnamed_video_faces = main_faces.filter(
                video_time__isnull=False, person__isnull=True
            )
            named_video_faces = main_faces.filter(
                video_time__isnull=False, person__isnull=False, deleted=False
            )
            rescan_video_ids = list(
                Photo.objects.filter(
                    owner=user,
                    out_of_library=False,
                    video=True,
                    in_trashcan=False,
                    removed=False,
                    faces__in=unnamed_video_faces | named_video_faces,
                )
                .distinct()
                .values_list("pk", flat=True)
            )

            deleted_video_frame_faces, _ = unnamed_video_faces.delete()
            cleared_named_video = named_video_faces.update(
                encoding="",
                unmatched_by="",
                cluster=None,
                cluster_person=None,
                cluster_probability=0.0,
                classification_person=None,
                classification_probability=0.0,
            )

            videos_marked_for_rescan = 0
            if rescan_video_ids:
                videos_marked_for_rescan = Photo.objects.filter(
                    owner=user,
                    out_of_library=False,
                    video=True,
                    pk__in=rescan_video_ids,
                ).update(faces_scanned_at=None)

            steps: list[JobStep] = []
            if rescan_video_ids:
                steps.append(
                    JobStep(
                        LongRunningJob.JOB_SCAN_FACES,
                        scan_faces,
                        (user,),
                        {
                            "full_scan": False,
                            "photo_ids": [str(pk) for pk in rescan_video_ids],
                        },
                    )
                )
            steps.append(
                JobStep(
                    LongRunningJob.JOB_GENERATE_FACE_EMBEDDINGS,
                    generate_face_embeddings,
                    (user,),
                )
            )
            if feature_enabled("FACE_CLUSTER"):
                steps.append(
                    JobStep(
                        LongRunningJob.JOB_CLUSTER_ALL_FACES,
                        cluster_all_faces,
                        (user,),
                    )
                )

            jobs = enqueue_for_request(
                user,
                steps,
                description="rebuilding face vectors",
                prerequisites=missing_models_prerequisites(user),
            )

        return Response(
            {
                "status": True,
                "job_id": str(jobs[-1].job_id) if jobs else None,
                "job_ids": [str(job.job_id) for job in jobs],
                "cleared_encodings": cleared_first_frame + cleared_named_video,
                "deleted_video_frame_faces": deleted_video_frame_faces,
                "videos_marked_for_rescan": videos_marked_for_rescan,
                "preserved_named_faces": preserved_named_faces,
            },
            status=status.HTTP_200_OK,
        )
