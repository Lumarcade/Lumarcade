import logging

from django.db import transaction
from django.db.models import F, QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.drf.exceptions import Conflict
from api.drf.pagination import DefaultPagination
from api.drf.params import parse_query
from api.drf.request_user import request_user
from api.jobs import store
from api.jobs.queue import (
    _lock_starts,
    _refuse_running,
    pause_queued_tasks,
    queue_depth,
    remove_queued_tasks,
    resume_queued_tasks,
)
from api.models import LongRunningJob
from api.models.task_queue import PAUSED, QueuedTask
from api.serializers.fields import loaded
from api.serializers.job import (
    CancelJobResponseSerializer,
    JobListQuery,
    LongRunningJobSerializer,
    PauseJobResponseSerializer,
    QueueAvailabilitySerializer,
    ResumeJobResponseSerializer,
    with_job_relations,
)

logger = logging.getLogger(__name__)


def _resume_entrypoint(job_type: int):
    from api.directory_watcher.processing_jobs import (
        generate_face_embeddings,
        generate_ocr,
        scan_faces,
    )
    from api.faces.classify import cluster_all_faces, train_faces

    return {
        LongRunningJob.JOB_TRAIN_FACES: train_faces,
        LongRunningJob.JOB_CLUSTER_ALL_FACES: cluster_all_faces,
        LongRunningJob.JOB_GENERATE_FACE_EMBEDDINGS: generate_face_embeddings,
        LongRunningJob.JOB_GENERATE_OCR: generate_ocr,
        LongRunningJob.JOB_SCAN_FACES: scan_faces,
    }.get(job_type)


def _refuse_unfinished_import(job: LongRunningJob) -> None:
    """An upload import job runs until its files are processed (#2737).

    Its target counts uploads still arriving and queued, so removing or
    cancelling it would drop their progress and the follow-ups that its end
    starts. It finishes by itself, at the latest when the sweeper finds it lost.
    """
    if job.job_type == LongRunningJob.JOB_IMPORT_UPLOADS and not job.finished:
        raise Conflict(
            "Uploads are still being imported; the job finishes by itself.",
            code="upload_import_running",
        )


# Jobs are written by the workers only: the API lists, opens, deletes and
# cancels them. A PATCH used to let the caller rewrite their own job row.
class LongRunningJobViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = (IsAuthenticated,)

    # Declared for router basename inference only; real access is scoped per-user
    # in get_queryset() below.
    queryset = LongRunningJob.objects.all()
    serializer_class = LongRunningJobSerializer
    pagination_class = DefaultPagination

    def get_queryset(self) -> QuerySet[LongRunningJob]:
        # Scope jobs to the requesting user so one user cannot list, retrieve,
        # delete or cancel another user's jobs. Staff/superusers retain
        # the global view. See issue #1861. Object-level actions (cancel/destroy)
        # inherit this via get_object().
        qs = with_job_relations(LongRunningJob.objects.all()).order_by(
            F("started_at").desc(nulls_first=True), "-queued_at"
        )
        user = request_user(self.request)
        own_jobs = qs.owned_by(user)
        query = parse_query(self.request, JobListQuery)
        status = query.get("status")
        job_type = query.get("job_type")
        if status == "open":
            own_jobs = own_jobs.filter(finished=False)
            qs = qs.filter(finished=False)
        elif status == "failed":
            own_jobs = own_jobs.filter(finished=True, failed=True)
            qs = qs.filter(finished=True, failed=True)
        elif status == "finished":
            own_jobs = own_jobs.filter(finished=True)
            qs = qs.filter(finished=True)
        if job_type is not None:
            own_jobs = own_jobs.filter(job_type=job_type)
            qs = qs.filter(job_type=job_type)

        if not (user.is_staff or user.is_superuser):
            # Non-staff are always confined to their own jobs. ?mine is not read
            # on this path on purpose: the parameter may only ever narrow a
            # queryset, never widen one, so no value of it — ?mine=false
            # included — can lift this restriction.
            return own_jobs

        # Staff see everything by default. The per-user jobs view (#1909) is the
        # same list narrowed to the caller, which staff opt into explicitly so
        # that "My Jobs" means the same thing for every role.
        if query["mine"]:
            return own_jobs
        return qs

    def perform_destroy(self, instance: LongRunningJob) -> None:
        _refuse_unfinished_import(instance)
        # Without its baseline the next incremental scan would read the whole
        # library again (#1104); the row goes once a newer library scan is in.
        if loaded(instance, "is_scan_baseline"):
            raise Conflict(
                "This scan is the reference for the next incremental scan. It "
                "can be removed once a newer scan of the whole library has finished.",
                code="scan_baseline",
            )
        instance.delete()

    @extend_schema(request=None, responses=CancelJobResponseSerializer)
    @action(detail=True, methods=["post"])
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        """Cancel a running or queued job."""
        job = self.get_object()

        if job.finished:
            raise ValidationError("Job is already finished", code="job_finished")
        _refuse_unfinished_import(job)

        # The job may have ended since the check above; then it keeps its outcome.
        if not job.cancel():
            raise ValidationError("Job is already finished", code="job_finished")

        # The task skips a cancelled job when it claims its row; removing it
        # from the broker as well frees its slot in the queue.
        remove_queued_tasks(job.job_id)

        return Response(
            {
                "status": True,
                "job": LongRunningJobSerializer(job).data,
            }
        )

    @extend_schema(request=None, responses=PauseJobResponseSerializer)
    @action(detail=True, methods=["post"])
    def pause(self, request: Request, pk: str | None = None) -> Response:
        """Pause a running or queued job at its next batch/item boundary."""
        job = self.get_object()
        if job.finished:
            raise ValidationError("Job is already finished", code="job_finished")
        _refuse_unfinished_import(job)
        if job.job_type not in LongRunningJob.PAUSABLE_JOB_TYPES:
            raise ValidationError("Job type cannot be paused", code="job_not_pausable")

        with transaction.atomic():
            locked = LongRunningJob.objects.select_for_update().get(pk=job.pk)
            if locked.finished:
                raise ValidationError("Job is already finished", code="job_finished")
            if locked.paused:
                raise Conflict("Job is already paused", code="job_already_paused")
            if not locked.pause():
                raise ValidationError("Job is already finished", code="job_finished")
            pause_queued_tasks(locked.job_id)

        refreshed = (
            with_job_relations(LongRunningJob.objects.filter(pk=job.pk)).first()
            or locked
        )
        return Response(
            {
                "status": True,
                "job": LongRunningJobSerializer(refreshed).data,
            }
        )

    @extend_schema(request=None, responses=ResumeJobResponseSerializer)
    @action(detail=True, methods=["post"])
    def resume(self, request: Request, pk: str | None = None) -> Response:
        """Resume a paused job from its saved checkpoint or remaining tasks."""
        job = self.get_object()
        if job.finished:
            raise ValidationError("Job is already finished", code="job_finished")
        if job.job_type not in LongRunningJob.PAUSABLE_JOB_TYPES:
            raise ValidationError("Job type cannot be paused", code="job_not_pausable")

        with transaction.atomic():
            locked = LongRunningJob.objects.select_for_update().get(pk=job.pk)
            _lock_starts(locked.started_by, [locked.job_type])
            if locked.finished:
                raise ValidationError("Job is already finished", code="job_finished")
            if not locked.paused:
                raise Conflict("Job is not paused", code="job_not_paused")
            _refuse_running(
                locked.started_by,
                [locked.job_type],
                exclude_job_id=locked.job_id,
            )

            paused_tasks = QueuedTask.objects.of_job(locked.job_id).filter(
                status=PAUSED
            )
            open_tasks = QueuedTask.objects.of_job(locked.job_id).open()
            if paused_tasks.exists() or open_tasks.exists():
                locked.resume(mark_resuming=locked.started_at is not None)
                resume_queued_tasks(locked.job_id)
            elif (
                locked.progress_target > 0
                and locked.progress_current >= locked.progress_target
            ):
                locked.complete()
            else:
                entrypoint = _resume_entrypoint(locked.job_type)
                if entrypoint is None:
                    locked.fail(
                        error="Paused job has no remaining queued tasks to resume"
                    )
                    raise Conflict(
                        "Paused job has no remaining queued tasks and was closed.",
                        code="job_resume_unavailable",
                    )
                locked.resume(mark_resuming=locked.started_at is not None)
                store.add(
                    entrypoint,
                    (locked.started_by,),
                    {"job_id": locked.job_id},
                )

        refreshed = (
            with_job_relations(LongRunningJob.objects.filter(pk=job.pk)).first()
            or locked
        )
        return Response(
            {
                "status": True,
                "job": LongRunningJobSerializer(refreshed).data,
            }
        )


class QueueAvailabilityView(APIView):
    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=QueueAvailabilitySerializer)
    def get(self, request: Request, format: str | None = None) -> Response:
        job_detail = None

        # Queued jobs count: their rows are written when they are queued. The
        # one shown is the job actually running, else the oldest queued one.
        # Rows past the stuck-job threshold (#1919) and upload imports (#2737)
        # are left out.
        running_job = (
            with_job_relations(LongRunningJob.objects.holding_the_queue())
            .order_by(F("started_at").asc(nulls_last=True), "queued_at")
            .first()
        )
        # The queue is shared, so whether it is busy stays a global answer, but
        # the job itself (type, progress, who started it) follows the #1861
        # rule above: its starter and staff see it, nobody else does.
        busy = running_job is not None
        user = request_user(request)
        shown_job = running_job
        if shown_job is None:
            paused_qs = with_job_relations(
                LongRunningJob.objects.paused().exclude(
                    job_type=LongRunningJob.JOB_IMPORT_UPLOADS
                )
            )
            if not (user.is_staff or user.is_superuser):
                paused_qs = paused_qs.owned_by(user)
            shown_job = paused_qs.order_by("-paused_at", "-queued_at").first()
        if shown_job is not None and (
            shown_job.started_by_id == user.id or user.is_staff or user.is_superuser
        ):
            job_detail = LongRunningJobSerializer(shown_job).data

        depth = queue_depth()
        return Response(
            {
                "status": True,
                "queue_can_accept_job": not busy,
                "job_detail": job_detail,
                # What waits behind the running job, so the job page can show
                # the backlog instead of leaving it to a maintenance script.
                "queue_waiting": depth.waiting,
                "queue_by_type": depth.by_type,
            }
        )
