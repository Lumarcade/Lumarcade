from __future__ import annotations

import datetime
import logging
import uuid
from collections import defaultdict
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, TypedDict

from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Q, QuerySet

from api.accounts.user_locks import AccountGoneError, lock_account
from api.dataviz.color_palettes import hex_palette
from api.faces.birth_dates import (
    birth_dates_of,
    photo_dates_of_faces,
    unborn_people,
    without_unborn,
)
from api.faces.cluster_manager import ClusterManager, faces_to_file
from api.faces.clustering_gate import (
    latest_face_id,
    lock_clustering,
    newer_clustering_recorded,
    record_clustering,
)
from api.faces.people import delete_people, lock_faces, referencing
from api.jobs.queue import enqueue_followup
from api.lazy_import import LazyModule
from api.models import Face, LongRunningJob, Person
from api.models.cluster import (
    UNKNOWN_CLUSTER_ID,
    Cluster,
    get_unknown_cluster,
    unit_length,
)
from api.models.long_running_job import JobCancelledError, JobPausedError
from api.models.person import PersonQuerySet
from api.models.user import User
from api.runtime.features import feature_enabled

if TYPE_CHECKING:
    import numpy.typing as npt
    from numpy import float64, intp

    from api.faces.hdbscan import HDBSCAN
    from api.faces.mlp import MLPClassifier
    from api.faces.pca import PCA

if TYPE_CHECKING:
    import numpy as np
else:
    np = LazyModule("numpy")

logger = logging.getLogger(__name__)


class _FaceMatrix(TypedDict):
    encoding: npt.NDArray[float64]
    id: list[int]
    person_id: list[int | None]


ENCODING_PAGE = 2000
CLUSTER_CENTROID_MIN_COSINE = 0.50
CLUSTER_SPAN_MIN_COSINE = 0.45
CLUSTER_SPLIT_MIN_COSINE = 0.52
CLUSTER_UPGMA_PREGROUP_THRESHOLD = 1500


# The numpy implementations load on first use: the API server imports this
# module but never clusters. The factories are module attributes so tests can
# patch them.
def make_pca(n_components: int) -> PCA:
    from api.faces.pca import PCA

    return PCA(n_components=n_components)


def make_hdbscan(
    *,
    min_cluster_size: int,
    min_samples: int,
    cluster_selection_epsilon: float,
    metric: str,
) -> HDBSCAN:
    from api.faces.hdbscan import HDBSCAN

    return HDBSCAN(
        min_cluster_size=min_cluster_size,
        min_samples=min_samples,
        cluster_selection_epsilon=cluster_selection_epsilon,
        metric=metric,
    )


def make_mlp_classifier(
    *, alpha: float, random_state: int, max_iter: int
) -> MLPClassifier:
    from api.faces.mlp import MLPClassifier

    return MLPClassifier(alpha=alpha, random_state=random_state, max_iter=max_iter)


# What training writes back: only its predictions. The label (``person``)
# and the cluster belong to the user and to clustering, and either can change
# while training runs; writing the loaded values back would undo that.
FACE_PREDICTION_COLUMNS = [
    "classification_person",
    "classification_probability",
    "cluster_person",
    "cluster_probability",
]
# Faces held before their predictions are written. Django's bulk_update splits
# a write further when the database caps the query parameters (SQLite).
FACE_WRITE_BATCH = 200
CLASSIFY_PAGE = 100


def build_person_color_map(user: User) -> dict[int, str]:
    """Map each person appearing in the user's faces to a palette color"""
    persons = list(
        Person.objects.filter(Face.objects.owner_q(user, through="faces__"))
        .values_list("id", flat=True)
        .distinct()
    )
    return dict(zip(persons, hex_palette(n_colors=len(persons))))


def collect_visualizable_faces(
    user: User, inferred: bool
) -> tuple[list[npt.NDArray[float64]], list[Face]]:
    """The user's non-deleted faces that carry an encoding and a crop, paired
    with those encodings. Labeled faces are only included when inferred ones are
    wanted. A face without a crop (legacy rows) has nothing to show on the chart."""
    face_encoding = []
    faces_with_encoding = []
    faces = Face.objects.owned_by(user).on_shown_photos().filter(deleted=False)
    paginator = Paginator(faces, 5000)

    for page in range(1, paginator.num_pages + 1):
        for face in paginator.page(page).object_list:
            if ((not face.person) or inferred) and face.encoding and face.image:
                face_encoding.append(face.get_encoding_array())
                faces_with_encoding.append(face)

    return face_encoding, faces_with_encoding


def build_scatter_point(
    face: Face, vis: npt.NDArray[float64], p2c: dict[int, str]
) -> dict[str, object]:
    person = face.person
    person_id = person.id if person else UNKNOWN_CLUSTER_ID
    return {
        "person_id": person_id,
        "person_name": person.name if person else "unknown",
        "person_label_is_inferred": not person,
        "color": p2c.get(person_id, "#000000"),
        "face_url": face.image.url,
        "value": {"x": vis[0], "y": vis[1], "size": vis[2]},
    }


def cluster_faces(user: User, inferred: bool = True) -> dict[str, object]:
    p2c = build_person_color_map(user)
    face_encoding, faces_with_encoding = collect_visualizable_faces(user, inferred)

    if len(face_encoding) == 0:
        return {"status": True, "data": []}

    pca = make_pca(n_components=3)
    vis_all = pca.fit_transform(face_encoding)

    res = [
        build_scatter_point(face, vis, p2c)
        for face, vis in zip(faces_with_encoding, vis_all)
    ]
    return {"status": True, "data": res}


def cluster_all_faces(user: User, job_id: uuid.UUID | str | None = None) -> bool:
    """Groups all faces into clusters for ease of labeling. It first deletes all
    existing clusters and cluster people, then regenerates them all; the
    user's named people are never deleted, not even those without faces. It
    will split clusters that have more than one kind of labeled face. Every clustering, whoever started it,
    moves the user's face watermark (``record_clustering``), so the upload
    follow-ups do not cluster the same faces again.
    :param user: the current user running the training
    :param job_id: the background job ID; None when ``scan_faces`` calls it
    """
    if not feature_enabled("FACE_CLUSTER"):
        logger.info("Face clustering is disabled")
        LongRunningJob.complete_unclaimed(job_id)
        return False

    lrj = LongRunningJob.claim(user, LongRunningJob.JOB_CLUSTER_ALL_FACES, job_id)
    if lrj is None:
        return False
    lrj.update_progress(current=0, target=1)

    try:
        # A cancel is honoured until the clusters are replaced (see
        # create_all_clusters); one during the rebuild still skips the
        # training follow-up (complete() below).
        lrj.stop_if_cancelled()
        lrj.stop_if_paused()
        target_count = create_all_clusters(user, lrj)

        lrj.stop_if_paused()
        lrj.update_progress(current=target_count, target=target_count)
        if not lrj.complete():
            logger.info("Face clustering job %s was cancelled", lrj.job_id)
            return False

        enqueue_followup(user, LongRunningJob.JOB_TRAIN_FACES, train_faces, user)
        return True

    except JobPausedError:
        raise
    except JobCancelledError:
        logger.info("Face clustering job %s was cancelled", lrj.job_id)
    except AccountGoneError:
        logger.info("The account of face clustering job %s is gone", lrj.job_id)
        lrj.cancel()
    except Exception as err:
        logger.exception("Face clustering job %s failed", lrj.job_id)
        lrj.fail(error=err)
    return False


@dataclass
class _EncodingRows:
    capacity: int
    ids: list[int] = field(default_factory=list)
    person_ids: list[int | None] = field(default_factory=list)
    matrix: npt.NDArray[float64] | None = None

    def add(
        self,
        face_id: int,
        encoding: npt.NDArray[float64],
        key: int | None = None,
        person_id: int | None = None,
    ) -> None:
        if self.matrix is None:
            self.matrix = np.empty((max(1, self.capacity), len(encoding)))
        if len(encoding) != self.matrix.shape[1]:
            logger.warning(
                "Skipping face %d: encoding length %d does not match expected %d "
                "(face recognition model may have changed)",
                face_id,
                len(encoding),
                self.matrix.shape[1],
            )
            return
        if len(self.ids) == len(self.matrix):
            logger.debug("Skipping face %d: more faces than were counted", face_id)
            return
        self.matrix[len(self.ids)] = encoding
        self.ids.append(face_id if key is None else key)
        self.person_ids.append(person_id)

    def data(self) -> _FaceMatrix:
        if self.matrix is None:
            return {"encoding": np.empty((0, 0)), "id": [], "person_id": []}
        return {
            "encoding": self.matrix[: len(self.ids)],
            "id": self.ids,
            "person_id": self.person_ids,
        }


def _encoding_pages(
    faces: QuerySet[Face], after: int = 0
) -> Iterator[list[tuple[int, int | None, str]]]:
    while True:
        rows = faces.filter(id__gt=after).values_list("id", "person_id", "encoding")
        page: list[tuple[int, int | None, str]] = [
            (face_id, person_id, encoding)
            for face_id, person_id, encoding in rows[:ENCODING_PAGE]
        ]
        yield page
        if len(page) < ENCODING_PAGE:
            return
        after = page[-1][0]


def collect_face_encodings(user: User, watermark: int) -> _FaceMatrix:
    faces = Face.objects.owned_by(user).for_recognition().filter(id__lte=watermark)
    rows = _EncodingRows(faces.count())
    for page in _encoding_pages(faces):
        for face_id, person_id, encoding in page:
            rows.add(face_id, stored_encoding(encoding), person_id=person_id)
    return rows.data()


def stored_encoding(encoding: str) -> npt.NDArray[float64]:
    return unit_length(np.frombuffer(bytes.fromhex(encoding)))


def resolve_min_cluster_size(user: User, target_count: int) -> int:
    """Double the cluster size for every 10x increase in target counts, unless the
    user has set a valid min_cluster_size"""
    if user.min_cluster_size not in (0, 1, None):
        return user.min_cluster_size
    if target_count > 100000:
        return 16
    if target_count > 10000:
        return 8
    if target_count > 1000:
        return 4
    return 2


def build_clusterer(user: User, target_count: int) -> HDBSCAN:
    return make_hdbscan(
        min_cluster_size=resolve_min_cluster_size(user, target_count),
        min_samples=user.min_samples if user.min_samples > 0 else 1,
        cluster_selection_epsilon=user.cluster_selection_epsilon,
        metric="euclidean",
    )


def group_indexes_by_label(
    labels: npt.NDArray[intp],
) -> dict[int, npt.NDArray[intp]]:
    return {label: np.where(labels == label)[0] for label in np.unique(labels)}


@dataclass(frozen=True)
class ClusterPlan:
    """What HDBSCAN found, before a row is written: each cluster's faces."""

    # (cluster id, face ids), largest cluster first; -1 is the unknown cluster.
    groups: list[tuple[int, list[int]]]
    # The digits of a cluster person's number ("Unknown 007").
    pad_len: int
    # The faces clustered.
    target_count: int


def _split_by_average_linkage(
    vectors: npt.NDArray[float64], min_cosine: float
) -> list[list[int]]:
    """Average-linkage (UPGMA) agglomerative split stopping below ``min_cosine``."""
    n = len(vectors)
    if n <= 1:
        return [list(range(n))] if n == 1 else []

    if n > CLUSTER_UPGMA_PREGROUP_THRESHOLD:
        groups: list[list[int]] = []
        rep_vecs: list[npt.NDArray[float64]] = []
        for idx in range(n):
            vec = vectors[idx]
            if rep_vecs:
                sims = np.asarray(rep_vecs) @ vec
                best = int(np.argmax(sims))
                if float(sims[best]) >= 0.75:
                    groups[best].append(idx)
                    continue
            groups.append([idx])
            rep_vecs.append(vec)
    else:
        groups = [[idx] for idx in range(n)]

    k = len(groups)
    if k <= 1:
        return groups

    # Exact average cosine between initial groups: sum_i sum_j (v_i . v_j) / (|A|*|B|)
    sums = np.vstack([vectors[g].sum(axis=0) for g in groups])
    sizes = np.array([len(g) for g in groups], dtype=np.float64)
    sim = (sums @ sums.T) / np.outer(sizes, sizes)
    np.fill_diagonal(sim, -np.inf)
    active = [True] * k

    while True:
        best_flat = int(np.argmax(sim))
        i, j = divmod(best_flat, k)
        best_sim = float(sim[i, j])
        if not np.isfinite(best_sim) or best_sim < min_cosine:
            break
        if i > j:
            i, j = j, i
        si, sj = sizes[i], sizes[j]
        s_new = si + sj
        groups[i].extend(groups[j])
        groups[j] = []
        active[j] = False
        sizes[i] = s_new

        for m in range(k):
            if not active[m] or m == i:
                continue
            avg_sim = (si * sim[i, m] + sj * sim[j, m]) / s_new
            sim[i, m] = avg_sim
            sim[m, i] = avg_sim

        sim[j, :] = -np.inf
        sim[:, j] = -np.inf
        sim[i, i] = -np.inf

    return [g for g, is_active in zip(groups, active) if is_active and g]


def _refine_unnamed_cluster(
    member_indices: npt.NDArray[intp],
    encodings: npt.NDArray[float64],
    min_cluster_size: int,
) -> tuple[list[list[int]], list[int]]:
    """Verify cosine purity of an unnamed HDBSCAN cluster and split chained merges."""
    n = len(member_indices)
    if n <= 1:
        return [member_indices.tolist()], []

    x = encodings[member_indices]
    if n > 1000:
        stride = max(1, n // 512)
        sample = x[::stride][:512]
        sim_mat = sample @ sample.T
    else:
        sim_mat = x @ x.T
    tri = sim_mat[np.triu_indices(len(sim_mat), k=1)]
    needs_split = bool(
        tri.size > 0
        and (
            float(tri.min()) < CLUSTER_SPAN_MIN_COSINE
            or float(np.percentile(tri, 10)) < CLUSTER_SPAN_MIN_COSINE
        )
    )

    candidate_subs = (
        _split_by_average_linkage(x, CLUSTER_SPLIT_MIN_COSINE)
        if needs_split
        else [list(range(n))]
    )

    refined: list[list[int]] = []
    rejected_local: list[int] = []
    for sub in candidate_subs:
        kept = list(sub)
        dropped_here = False
        for _ in range(2):
            if not kept:
                break
            centroid = unit_length(x[kept].sum(axis=0))
            if not np.any(centroid):
                rejected_local.extend(kept)
                kept = []
                dropped_here = True
                break
            sims = x[kept] @ centroid
            next_kept = [idx for idx, s in zip(kept, sims) if float(s) >= CLUSTER_CENTROID_MIN_COSINE]
            if len(next_kept) < len(kept):
                dropped = set(kept) - set(next_kept)
                rejected_local.extend(sorted(dropped))
                kept = next_kept
                dropped_here = True
            else:
                break

        if not kept:
            continue
        if (needs_split or dropped_here) and len(kept) < min_cluster_size:
            rejected_local.extend(kept)
        else:
            refined.append([int(member_indices[i]) for i in kept])

    return refined, [int(member_indices[i]) for i in rejected_local]


def plan_clusters(user: User, watermark: int) -> ClusterPlan:
    """Cluster the encodings of the user's faces; nothing is written."""
    data = collect_face_encodings(user, watermark)
    target_count = len(data["id"])
    if target_count == 0:
        return ClusterPlan([], 1, 0)

    min_cluster_size = resolve_min_cluster_size(user, target_count)
    clt = build_clusterer(user, target_count)
    logger.info("Before finding clusters")
    clt.fit(data["encoding"])
    logger.info("After finding clusters")

    sorted_indexes = group_indexes_by_label(clt.labels_)
    logger.info("Found %s clusters", len(sorted_indexes))

    person_ids = data["person_id"]
    encodings = data["encoding"]
    refined_groups: list[list[int]] = []
    unknown_indices: list[int] = []

    for label_id in sorted(
        sorted_indexes, key=lambda key: np.size(sorted_indexes[key]), reverse=True
    ):
        idx_arr = sorted_indexes[label_id]
        if int(label_id) == UNKNOWN_CLUSTER_ID:
            unknown_indices.extend(int(i) for i in idx_arr)
            continue

        labeled_idx = [int(i) for i in idx_arr if person_ids[int(i)] is not None]
        unlabeled_idx = [int(i) for i in idx_arr if person_ids[int(i)] is None]

        if not labeled_idx:
            subclusters, rejected = _refine_unnamed_cluster(
                idx_arr, encodings, min_cluster_size
            )
            refined_groups.extend(subclusters)
            unknown_indices.extend(rejected)
        else:
            if unlabeled_idx:
                by_person: dict[int, list[int]] = defaultdict(list)
                for idx in labeled_idx:
                    pid = person_ids[idx]
                    assert pid is not None
                    by_person[pid].append(idx)
                centroids = [
                    unit_length(encodings[idxs].sum(axis=0))
                    for idxs in by_person.values()
                ]
                kept_unlabeled: list[int] = []
                for idx in unlabeled_idx:
                    max_cos = max(float(np.dot(encodings[idx], c)) for c in centroids)
                    if max_cos >= CLUSTER_CENTROID_MIN_COSINE:
                        kept_unlabeled.append(idx)
                    else:
                        unknown_indices.append(idx)
                refined_groups.append(labeled_idx + kept_unlabeled)
            else:
                refined_groups.append(labeled_idx)

    refined_groups.sort(key=len, reverse=True)
    groups: list[tuple[int, list[int]]] = []
    cluster_count = 0
    for grp in refined_groups:
        cluster_count += 1
        groups.append((cluster_count, [data["id"][i] for i in grp]))
    if unknown_indices:
        groups.append((UNKNOWN_CLUSTER_ID, [data["id"][i] for i in unknown_indices]))

    # Keep largest-first order across all groups, placing UNKNOWN_CLUSTER_ID
    # before same-sized numbered clusters to match np.unique label order.
    groups.sort(
        key=lambda item: (
            -len(item[1]),
            0 if item[0] == UNKNOWN_CLUSTER_ID else 1,
            item[0],
        )
    )
    return ClusterPlan(groups, len(str(max(1, len(groups)))), target_count)


def write_clusters(
    user: User, plan: ClusterPlan, lrj: LongRunningJob | None = None
) -> None:
    """Save the clusters of ``plan`` and file the faces under them.

    The faces are read again: one deleted since the plan is left out.
    """
    created = 0
    count = 0
    commit_time = datetime.datetime.now() + datetime.timedelta(seconds=5)
    for cluster_id, face_ids in plan.groups:
        count += len(face_ids)
        faces = faces_to_file(face_ids)
        created += len(
            ClusterManager.try_add_cluster(user, cluster_id, faces, plan.pad_len)
        )
        if commit_time < datetime.datetime.now() and lrj is not None:
            lrj.update_progress(current=count, target=plan.target_count)
            commit_time = datetime.datetime.now() + datetime.timedelta(seconds=5)
    logger.info("Created %s clusters", created)


def create_all_clusters(user: User, lrj: LongRunningJob | None = None) -> int:
    """Replace the user's clusters and cluster people with a new clustering.

    HDBSCAN runs first, outside any transaction: it can take minutes, and on
    SQLite an open write transaction blocks every other writer. The old rows
    are then deleted and the new ones written in one transaction under the
    user's clustering lock, so a rebuild that fails half-way leaves the old
    clusters, and two rebuilds never interleave. Returns the faces clustered.
    :param user: the current user
    :param lrj: LongRunningJob to update, if needed
    """
    logger.info("Creating clusters")
    # Taken before the faces are read: a face added while the rebuild runs
    # is not in it, so the upload follow-ups count it as new (#2738).
    watermark = latest_face_id(user)
    if lrj is not None:
        lrj.stop_if_paused()
    plan = plan_clusters(user, watermark)
    if lrj is not None:
        lrj.stop_if_cancelled()
        lrj.stop_if_paused()
    with transaction.atomic():
        lock_account(user)
        lock_clustering(user)
        if newer_clustering_recorded(user, watermark):
            logger.info("A newer clustering of user %s ran meanwhile", user.id)
            return plan.target_count
        lock_rebuilt_rows(user, plan)
        delete_clustered_people(user)
        delete_clusters(user)
        write_clusters(user, plan, lrj)
        record_clustering(user, watermark)
    return plan.target_count


# Clustering one user rebuilds only that user's rows it made itself: each
# delete below is scoped to ``user``, so another user's people and clusters
# survive it (#2732), and only clusters and cluster people are deleted. The
# user's named people stay, even without faces: one made by hand, or with a
# birth date and its faces moved away, is the user's, not the clustering's.
# A face's rejection of a cluster person ("Not Unknown 12") goes with that
# person: the rebuilt clusters are new people it says nothing about.


def clustered_people(user: User) -> PersonQuerySet:
    return Person.objects.owned_by(user).filter(
        kind__in=(Person.KIND_CLUSTER, Person.KIND_UNKNOWN)
    )


def lock_rebuilt_rows(user: User, plan: ClusterPlan) -> None:
    doomed = clustered_people(user).lock_for_delete()
    recognised = Face.objects.owned_by(user).for_recognition().order_by().values("pk")
    planned = [face_id for _, face_ids in plan.groups for face_id in face_ids]
    lock_faces(
        Q(cluster__in=Cluster.objects.owned_by(user).values("pk"))
        | Q(pk__in=recognised)
        | referencing(doomed)
        | Q(pk__in=planned)
    )


def delete_clusters(user: User) -> None:
    """Delete the user's clusters"""
    logger.info("Deleting the clusters of user %s", user.id)
    Cluster.objects.owned_by(user).delete()


def delete_clustered_people(user: User) -> None:
    """Delete the user's cluster people ("Unknown NNN" and "Unknown - Other")"""
    logger.info("Deleting the clustered people of user %s", user.id)
    delete_people(clustered_people(user))


def classifier_input(
    encodings: npt.ArrayLike,
) -> npt.NDArray[float64]:
    """Unit-length encodings scaled by the square root of their length, so each
    number spreads about as much as 1. The classifier is as accurate on plain
    unit-length encodings but needs about three times the iterations."""
    array = np.asarray(encodings, dtype=np.float64)
    if array.ndim != 2:
        return array
    return array * np.sqrt(array.shape[1])


def fit_mlp(encodings: npt.NDArray[float64], ids: npt.NDArray[intp]) -> MLPClassifier:
    return make_mlp_classifier(alpha=1e-5, random_state=1, max_iter=1000).fit(
        classifier_input(encodings), ids
    )


def labelled_faces(user: User) -> QuerySet[Face]:
    return Face.objects.owned_by(user).for_recognition().filter(person__isnull=False)


def unlabelled_faces(user: User) -> QuerySet[Face]:
    return Face.objects.owned_by(user).for_recognition().filter(person__isnull=True)


def known_encodings(user: User) -> tuple[_EncodingRows, int]:
    faces = labelled_faces(user)
    clusters = Cluster.objects.owned_by(user).filter(person__kind=Person.KIND_CLUSTER)
    rows = _EncodingRows(faces.count() + clusters.count())
    for page in _encoding_pages(faces):
        for face_id, person_id, encoding in page:
            assert person_id is not None
            rows.add(face_id, stored_encoding(encoding), key=person_id)
    labelled = len(rows.ids)
    for cluster_id, person_id, mean in clusters.order_by("pk").values_list(
        "pk", "person_id", "mean_face_encoding"
    ):
        assert person_id is not None
        logger.debug("Adding the centroid of person %s", person_id)
        rows.add(cluster_id, stored_encoding(mean), key=person_id)
    return rows, labelled


def most_probable_class(
    classes: Sequence[int], probabilities: Sequence[float] | npt.NDArray[float64]
) -> tuple[int, float]:
    """The last class whose probability equals the highest one, and that probability"""
    highest_probability = max(probabilities)
    highest_class = 0
    for i, target in enumerate(classes):
        if highest_probability == probabilities[i]:
            highest_class = target
    return highest_class, highest_probability


def likeliest_class(
    classes: Sequence[int], probabilities: Sequence[float] | npt.NDArray[float64]
) -> tuple[int | None, float]:
    """``most_probable_class``, or None when no class has a chance: every one
    was ruled out (people born after the photo, #2752), so no suggestion."""
    person_id, probability = most_probable_class(classes, probabilities)
    if probability <= 0:
        return None, 0.0
    return person_id, probability


def rejected_people_of(face_ids: Iterable[int]) -> dict[int, set[int]]:
    """The people each face was rejected for ("Not Anna", #2747), by face id"""
    rejected: dict[int, set[int]] = defaultdict(set)
    for face_id, person_id in Face.rejected_persons.through.objects.filter(
        face_id__in=face_ids
    ).values_list("face_id", "person_id"):
        rejected[face_id].add(person_id)
    return rejected


def cosine_to_confidence(cosine: float) -> float:
    """Map unit-vector cosine similarity into a calibrated [0.0, 0.999] confidence.

    * <= 0.35 -> 0.0
    * 0.50    -> 0.70 (matches frontend default minConfidence=0.70)
    * 0.65    -> 0.95
    * 0.85+   -> 0.99..0.999
    """
    if cosine <= 0.35:
        return 0.0
    if cosine <= 0.50:
        return 0.70 * (cosine - 0.35) / 0.15
    if cosine <= 0.65:
        return 0.70 + 0.25 * (cosine - 0.50) / 0.15
    if cosine <= 0.85:
        return 0.95 + 0.04 * (cosine - 0.65) / 0.20
    return min(0.999, 0.99 + 0.009 * min(1.0, (cosine - 0.85) / 0.15))


def _compute_person_centroids(
    encodings: npt.NDArray[float64], ids: Sequence[int]
) -> dict[int, npt.NDArray[float64]]:
    sums: dict[int, npt.NDArray[float64]] = {}
    for vec, pid in zip(encodings, ids):
        key = int(pid)
        if key in sums:
            sums[key] = sums[key] + vec
        else:
            sums[key] = vec.copy()
    return {pid: unit_length(vec) for pid, vec in sums.items()}


@dataclass
class _Classifiers:
    """What ``train_faces`` predicts the person of an unlabelled face with."""

    # Trained on the labelled faces; None when there are none.
    person: MLPClassifier | None
    # Trained on the labelled faces and the centroids of the clusters.
    cluster: MLPClassifier
    # A face in this cluster gets no cluster person.
    unknown_cluster: Cluster
    # The birth dates of the user's people that have one (#2752).
    birth_dates: Mapping[int, datetime.date] = field(default_factory=dict)
    # Unit centroids per person/cluster id for cosine confidence calibration.
    person_centroids: Mapping[int, npt.NDArray[float64]] = field(default_factory=dict)
    # When there are 0 manually named faces, bypass overfit single-centroid MLP softmax.
    use_cosine_only_for_cluster: bool = False

    def predicted_persons(self) -> dict[int, Person]:
        """The people the classifiers can predict that still exist, by id.

        A recluster running meanwhile deletes the cluster people, and the user
        can delete a person: a prediction of one of them is left empty.
        """
        classes = {int(class_id) for class_id in self.cluster.classes_}
        if self.person is not None:
            classes.update(int(class_id) for class_id in self.person.classes_)
        return Person.objects.in_bulk(classes)

    def born_only(
        self,
        unborn: Collection[int],
        cluster_probabilities: Sequence[float] | npt.NDArray[float64],
        classification_probabilities: Sequence[float] | npt.NDArray[float64],
    ) -> tuple[
        Sequence[float] | npt.NDArray[float64], Sequence[float] | npt.NDArray[float64]
    ]:
        """Both rows of probabilities with the ``unborn`` people at 0 (#2752).

        Any person ruled out for the face goes here too: the people the user
        said it is not (#2747) are passed along with the unborn ones.
        """
        if not unborn:
            return cluster_probabilities, classification_probabilities
        if self.person is not None:
            classification_probabilities = without_unborn(
                self.person.classes_, classification_probabilities, unborn
            )
        return (
            without_unborn(self.cluster.classes_, cluster_probabilities, unborn),
            classification_probabilities,
        )


def existing_prediction(
    persons: Mapping[int, Person], person_id: int | None, probability: float
) -> tuple[Person | None, float]:
    """``person_id`` with its probability, or no one when that person is gone
    or there is no prediction"""
    person = None if person_id is None else persons.get(int(person_id))
    if person is None:
        return None, 0.0
    return person, probability


def assign_face_predictions(
    face: Face,
    cluster_probabilities: Sequence[float] | npt.NDArray[float64],
    classification_probabilities: Sequence[float] | npt.NDArray[float64],
    classifiers: _Classifiers,
    persons: Mapping[int, Person],
    encoding: npt.NDArray[float64] | None = None,
) -> None:
    face.cluster_probability = 0.0
    face.classification_probability = 0.0

    # Find the probability in the probability array corresponding to the person
    # that we currently believe the face is, even a simulated "unknown" person
    if face.cluster_id != classifiers.unknown_cluster.id:
        if (
            classifiers.use_cosine_only_for_cluster
            and encoding is not None
            and classifiers.person_centroids
        ):
            calibrated_probs = [
                cosine_to_confidence(
                    float(np.dot(encoding, classifiers.person_centroids[int(pid)]))
                )
                if float(prob) > 0 and int(pid) in classifiers.person_centroids
                else 0.0
                for pid, prob in zip(classifiers.cluster.classes_, cluster_probabilities)
            ]
            cluster_person_id, cluster_prob = likeliest_class(
                classifiers.cluster.classes_, calibrated_probs
            )
            face.cluster_person, face.cluster_probability = existing_prediction(
                persons, cluster_person_id, cluster_prob
            )
        else:
            cluster_person_id, cluster_prob = likeliest_class(
                classifiers.cluster.classes_, cluster_probabilities
            )
            if (
                cluster_person_id is not None
                and encoding is not None
                and int(cluster_person_id) in classifiers.person_centroids
            ):
                cal_prob = cosine_to_confidence(
                    float(
                        np.dot(
                            encoding,
                            classifiers.person_centroids[int(cluster_person_id)],
                        )
                    )
                )
                cluster_prob = min(float(cluster_prob), cal_prob)
            face.cluster_person, face.cluster_probability = existing_prediction(
                persons, cluster_person_id, cluster_prob
            )

    if classifiers.person:
        classification_person, classification_probability = likeliest_class(
            classifiers.person.classes_, classification_probabilities
        )
        if classification_person is None:
            face.classification_person = None
        elif classification_person:
            if (
                encoding is not None
                and int(classification_person) in classifiers.person_centroids
            ):
                cal_prob = cosine_to_confidence(
                    float(
                        np.dot(
                            encoding,
                            classifiers.person_centroids[int(classification_person)],
                        )
                    )
                )
                classification_probability = min(
                    float(classification_probability), cal_prob
                )
            face.classification_person, face.classification_probability = (
                existing_prediction(
                    persons, classification_person, classification_probability
                )
            )


def classify_face_page(
    classifiers: _Classifiers,
    page_encodings: list[npt.NDArray[float64]],
    page_id: list[int],
    lrj: LongRunningJob,
    target_count: int,
    progress_offset: int = 0,
) -> None:
    # By id, so a face deleted meanwhile is skipped instead of shifting the
    # predictions of the faces after it onto the wrong face.
    faces_by_id = Face.objects.in_bulk(page_id)
    persons = classifiers.predicted_persons()
    taken_by_face = photo_dates_of_faces(page_id) if classifiers.birth_dates else {}
    rejected = rejected_people_of(page_id)
    face_encodings_unknown_np = classifier_input(page_encodings)
    cluster_probs = classifiers.cluster.predict_proba(face_encodings_unknown_np)
    classification_probs: npt.NDArray[float64] | list[list[float]]
    if classifiers.person:
        classification_probs = classifiers.person.predict_proba(
            face_encodings_unknown_np
        )
    else:
        classification_probs = [
            [0.0] * len(classifiers.cluster.classes_) for _ in cluster_probs
        ]

    commit_time = datetime.datetime.now() + datetime.timedelta(seconds=5)
    face_stack = []

    for idx, (
        face_id,
        encoding,
        cluster_probabilities,
        classification_probabilities,
    ) in enumerate(
        zip(page_id, page_encodings, cluster_probs, classification_probs)
    ):
        face = faces_by_id.get(face_id)
        if face is None:
            continue
        # Never a person born after the photo was taken (#2752)
        unborn = unborn_people(classifiers.birth_dates, taken_by_face.get(face_id))
        # Nor one the user said the face is not ("Not Anna", #2747)
        ruled_out = unborn | rejected.get(face_id, set())
        assign_face_predictions(
            face,
            *classifiers.born_only(
                ruled_out, cluster_probabilities, classification_probabilities
            ),
            classifiers,
            persons,
            encoding=encoding,
        )
        face_stack.append(face)
        if commit_time < datetime.datetime.now():
            lrj.update_progress(current=progress_offset + idx + 1, target=target_count)
            commit_time = datetime.datetime.now() + datetime.timedelta(seconds=5)
        if len(face_stack) > FACE_WRITE_BATCH:
            store_predictions(face_stack)
            face_stack = []

    store_predictions(face_stack)


def store_predictions(faces: list[Face]) -> None:
    referenced = {
        person_id
        for face in faces
        for person_id in (face.cluster_person_id, face.classification_person_id)
        if person_id is not None
    }
    with transaction.atomic():
        alive = Person.objects.filter(pk__in=referenced).lock_for_update()
        for face in faces:
            if face.cluster_person_id not in alive | {None}:
                face.cluster_person = None
                face.cluster_probability = 0.0
            if face.classification_person_id not in alive | {None}:
                face.classification_person = None
                face.classification_probability = 0.0
        unlabelled = set(
            Face.objects.filter(pk__in=[face.pk for face in faces])
            .order_by("pk")
            .select_for_update(no_key=True)
            .values_list("pk", "person_id", "deleted")
        ) & {(face.pk, None, False) for face in faces}
        rejected = rejected_people_of([pk for pk, _, _ in unlabelled])
        still_open = [face for face in faces if (face.pk, None, False) in unlabelled]
        for face in still_open:
            _drop_rejected(face, rejected.get(face.pk, set()))
        Face.objects.bulk_update(still_open, FACE_PREDICTION_COLUMNS)


def _drop_rejected(face: Face, rejected: Collection[int]) -> None:
    if face.cluster_person_id in rejected:
        face.cluster_person = None
        face.cluster_probability = 0.0
    if face.classification_person_id in rejected:
        face.classification_person = None
        face.classification_probability = 0.0


def fit_person_classifier(known: _FaceMatrix, labelled: int) -> MLPClassifier | None:
    """The classifier of the labelled faces; None when no face is labelled"""
    if not labelled:
        return None
    logger.info("Before fitting")
    classifier = fit_mlp(known["encoding"][:labelled], np.array(known["id"][:labelled]))
    logger.info("After fitting")
    return classifier


def unlabelled_pages(
    user: User, dimension: int, after: int = 0
) -> Iterator[tuple[list[npt.NDArray[float64]], list[int]]]:
    for page in _encoding_pages(unlabelled_faces(user), after=after):
        encodings: list[npt.NDArray[float64]] = []
        ids: list[int] = []
        for face_id, _, encoding in page:
            vector = stored_encoding(encoding)
            if len(vector) != dimension:
                logger.error(
                    "Discarding face %s: encoding shape %s (expected %s)",
                    face_id,
                    len(vector),
                    dimension,
                )
                continue
            encodings.append(vector)
            ids.append(face_id)
        for start in range(0, len(ids), CLASSIFY_PAGE):
            yield (
                encodings[start : start + CLASSIFY_PAGE],
                ids[start : start + CLASSIFY_PAGE],
            )


def finish_without_predictions(
    lrj: LongRunningJob, result: dict[str, object] | None = None
) -> bool:
    lrj.update_progress(current=2, target=2)
    return lrj.complete(result=result)


def train_and_predict(user: User, lrj: LongRunningJob) -> bool:
    """The work of ``train_faces``; returns whether the job completed."""
    rows, labelled = known_encodings(user)
    lrj.stop_if_cancelled()
    lrj.stop_if_paused()
    known = rows.data()
    person_classifier = fit_person_classifier(known, labelled)
    if not known["id"]:
        logger.info("Nothing to train for user %s", user.id)
        return finish_without_predictions(
            lrj, {"status": "completed", "nothing_to_train": True}
        )

    lrj.stop_if_cancelled()
    lrj.stop_if_paused()
    logger.info("Before cluster fitting")
    cluster_classifier = fit_mlp(known["encoding"], np.array(known["id"]))
    logger.info("After cluster fitting")
    dimension = known["encoding"].shape[1]
    person_centroids = _compute_person_centroids(known["encoding"], known["id"])
    del rows, known

    checkpoint_data = lrj.get_checkpoint()
    after_face_id = int(checkpoint_data.get("last_face_id", 0))
    processed = int(checkpoint_data.get("processed", 0))
    saved_target = int(checkpoint_data.get("target", 0))

    target_count = saved_target or unlabelled_faces(user).count()
    if target_count == 0:
        logger.info("No unlabelled faces to predict")
        return finish_without_predictions(lrj)
    logger.info("Number of unlabelled faces: %s", target_count)

    classifiers = _Classifiers(
        person=person_classifier,
        cluster=cluster_classifier,
        unknown_cluster=get_unknown_cluster(user=user),
        birth_dates=birth_dates_of(user),
        person_centroids=person_centroids,
        use_cosine_only_for_cluster=(labelled == 0),
    )
    for encodings, ids in unlabelled_pages(user, dimension, after=after_face_id):
        lrj.stop_if_cancelled()
        lrj.stop_if_paused()
        classify_face_page(
            classifiers, encodings, ids, lrj, target_count, progress_offset=processed
        )
        processed += len(ids)
        if ids:
            lrj.save_checkpoint(
                {
                    "last_face_id": ids[-1],
                    "processed": processed,
                    "target": target_count,
                }
            )
            lrj.update_progress(current=min(processed, target_count), target=target_count)

    lrj.update_progress(current=target_count, target=target_count)
    return lrj.complete()


def train_faces(user: User, job_id: uuid.UUID | str) -> bool:
    """Given existing Cluster records for all faces, determines the probability
    that unknown faces belong to those Clusters. It takes any known, labeled faces
    and adds the centroids of "unknown" clusters, assuming that those clusters
    correspond to *some* face. It then trains a classifier on that data to use
    in calculating the probabilities for unknown faces.
    :param user: the current user running the training
    :param job_id: the background job ID
    """
    lrj = LongRunningJob.claim(user, LongRunningJob.JOB_TRAIN_FACES, job_id)
    if lrj is None:
        return False
    if not lrj.get_checkpoint():
        lrj.update_progress(current=1, target=2)
    try:
        return train_and_predict(user, lrj)
    except JobPausedError:
        raise
    except JobCancelledError:
        logger.info("Face training job %s was cancelled", lrj.job_id)
        return False
    except Exception as err:
        logger.exception("Face training job %s failed", lrj.job_id)
        lrj.fail(error=err)
        return False
