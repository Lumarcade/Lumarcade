"""Finding the people of a video in its later frames, not only the first (#2761).

A video's big thumbnail is its first frame, and Scan Faces used to read only
that: whoever walked in later was never found. ``frame_faces`` reads up to
``MAX_FRAMES`` frames spread over the video, asks the face service for the
faces in each and keeps one face per person: a face whose encoding matches a
face the video has already (``SAME_PERSON_SIMILARITY``), or a bigger one from
another frame, is the same person seen again. The bigger face of a person is
the one kept, since it is the sharper crop and the better encoding.

The work per video is bounded: ``MAX_FRAMES`` frames, ``FRAME_TIMEOUT`` per
ffmpeg run and ``TIME_BUDGET_SECONDS`` for all of them. The frames go into a
temporary folder, deleted when the scan of the video is done.
"""

from __future__ import annotations

import logging
import math
import os
import tempfile
import time
from dataclasses import dataclass
from io import BytesIO
from typing import TYPE_CHECKING

import PIL.Image

from api.faces import extractor
from api.faces.extractor import detection_of, pose_of
from api.faces.geometry import box_in_picture, min_face_height, relative_size
from api.faces.recognition import face_model_name, get_face_encodings
from api.faces.sharpness import sharpness_of
from api.lazy_import import LazyModule
from api.models.cluster import unit_length
from api.models.face import Face
from api.photos.right_drive import on_wrong_drive
from api.video import frames

if TYPE_CHECKING:
    import numpy.typing as npt
    from numpy import float64

    from api.models import Photo

if TYPE_CHECKING:
    import numpy as np
else:
    np = LazyModule("numpy")

logger = logging.getLogger(__name__)

# Frames read per video, on top of the first one the big thumbnail shows.
MAX_FRAMES = 8
# A shorter video is read on its first frame only, as before.
MIN_VIDEO_SECONDS = 2.0
# The frames are spread from 5 % to 95 % of the video: its very start is the
# big thumbnail, and its last frames are often a fade or a pocket.
FIRST_FRAME_SHARE = 0.05
LAST_FRAME_SHARE = 0.95
# Frames closer together than this show the same moment.
MIN_FRAME_GAP_SECONDS = 1.0
# Grabbing and reading the frames of one video stops after this; the faces
# found until then are kept.
TIME_BUDGET_SECONDS = 120.0
# Two faces whose encodings are at least this similar (cosine) are one
# person: the face recognition models give one person's faces 0.5 and more,
# two people's well below.
SAME_PERSON_SIMILARITY = 0.5
VIDEO_FRAME_MIN_DET_SCORE = 0.70
VIDEO_FRAME_MIN_SHARPNESS = 15.0
VIDEO_FRAME_MAX_ABS_YAW = 25.0
VIDEO_FRAME_MAX_ABS_PITCH = 20.0


@dataclass
class FrameFace:
    """A face found in a video frame: when, its crop, its box and its encoding."""

    video_time: float
    image: PIL.Image.Image
    # (top, right, bottom, left) in the frame's pixels.
    location: tuple[int, int, int, int]
    encoding: npt.NDArray[float64]
    det_score: float | None = None
    relative_size: float | None = None
    sharpness: float | None = None
    pose_yaw: float | None = None
    pose_pitch: float | None = None

    @property
    def height(self) -> int:
        return self.location[2] - self.location[0]


def video_seconds(video_length: str | None) -> float | None:
    """The length of a video in seconds from ``Photo.video_length``, or None.

    The scan stores what ExifTool read (a number of seconds); a video it
    could not read has none.
    """
    try:
        seconds = float(video_length or "")
    except ValueError:
        return None
    return seconds if seconds > 0 else None


def frame_times(seconds: float | None) -> list[float]:
    """The seconds of the frames to read, evenly spread over the video.

    None for a video shorter than ``MIN_VIDEO_SECONDS`` or of unknown length.
    At most ``MAX_FRAMES``, and no closer together than
    ``MIN_FRAME_GAP_SECONDS``.
    """
    if seconds is None or seconds < MIN_VIDEO_SECONDS:
        return []
    first = seconds * FIRST_FRAME_SHARE
    last = seconds * LAST_FRAME_SHARE
    # Two at least: MIN_VIDEO_SECONDS spreads them a gap apart or more.
    count = max(2, min(MAX_FRAMES, int((last - first) // MIN_FRAME_GAP_SECONDS) + 1))
    step = (last - first) / (count - 1)
    return [round(first + index * step, 3) for index in range(count)]


def frame_faces(photo: Photo) -> list[FrameFace]:
    times = frame_times(video_seconds(photo.video_length))
    if not times or photo.main_file is None:
        return []
    if on_wrong_drive(photo.owner_id, photo.main_file.path):
        return []
    return _faces_in_frames(photo, times)


def _candidate_priority(face: FrameFace) -> tuple[int, float, int]:
    if face.pose_yaw is not None or face.pose_pitch is not None:
        pose_angle = math.hypot(face.pose_yaw or 0.0, face.pose_pitch or 0.0)
        pose_bucket = int(pose_angle // 5.0)
    else:
        pose_bucket = 0
    sharpness = round(face.sharpness, 2) if face.sharpness is not None else 0.0
    return (pose_bucket, -sharpness, -face.height)


def distinct_people(
    candidates: list[FrameFace], known: list[npt.NDArray[float64]]
) -> list[FrameFace]:
    """The candidates showing a person none of ``known`` (unit length) shows.

    Frontal, sharper, and bigger faces first, so the cleanest representative of
    each person is kept; between tied faces, the earlier frame's. The kept
    faces' encodings are added to ``known``.
    """
    kept: list[FrameFace] = []
    for candidate in sorted(candidates, key=_candidate_priority):
        encoding = unit_length(candidate.encoding)
        if _same_person_as_any(encoding, known):
            continue
        kept.append(candidate)
        known.append(encoding)
    return kept


def _same_person_as_any(
    encoding: npt.NDArray[float64], known: list[npt.NDArray[float64]]
) -> bool:
    """Whether ``encoding`` is close enough to one of ``known`` to be that person.

    An encoding of another length comes from another face model and is
    never a match.
    """
    return any(
        other.shape == encoding.shape
        and float(np.dot(encoding, other)) >= SAME_PERSON_SIMILARITY
        for other in known
    )


def _faces_in_frames(photo: Photo, times: list[float]) -> list[FrameFace]:
    """The faces of the frames at ``times``, until ``TIME_BUDGET_SECONDS`` is spent."""
    assert photo.main_file is not None
    deadline = time.monotonic() + TIME_BUDGET_SECONDS
    found: list[FrameFace] = []
    with tempfile.TemporaryDirectory(prefix="librephotos-frames-") as folder:
        for index, seconds in enumerate(times):
            if time.monotonic() > deadline:
                logger.warning(
                    "video %s: frame scan stopped after %d of %d frames",
                    photo.image_hash,
                    index,
                    len(times),
                )
                break
            frame_path = os.path.join(folder, f"{index}-frame.jpg")
            try:
                frames.grab_frame(
                    photo.main_file.path,
                    seconds,
                    frame_path,
                    photo.video_color_transfer,
                )
            except frames.FrameError as error:
                logger.warning(
                    "video %s: no frame at %.1f s: %s", photo.image_hash, seconds, error
                )
                continue
            found += _faces_in_frame(photo, seconds, frame_path)
    return found


def _crop_sharpness(crop: PIL.Image.Image) -> float | None:
    if crop.mode in ("RGBA", "P"):
        crop = crop.convert("RGB")
    with BytesIO() as buf:
        crop.save(buf, format="JPEG")
        return sharpness_of(buf.getvalue())


def _faces_in_frame(photo: Photo, seconds: float, frame_path: str) -> list[FrameFace]:
    """The faces the face service finds in one frame, passing quality detox gates.

    A detection without an encoding, low det_score, excessive blur, or extreme
    head pose is skipped so low-quality video frames cannot poison clustering.
    A box going past the edge of the frame is cut to it (#2922).
    """
    detected = extractor.extract_from_face_service(frame_path)
    if not detected:
        return []
    with PIL.Image.open(frame_path) as frame:
        picture = np.array(frame.convert("RGB"))
    height, width = picture.shape[:2]
    min_height = min_face_height(picture.shape, photo.owner.min_face_size)
    found: list[FrameFace] = []
    for detection in detected:
        top, right, bottom, left = detection[:4]
        encoding, det_score = detection_of(detection)
        pose_yaw, pose_pitch = pose_of(detection)
        if encoding is None or bottom - top < min_height:
            continue
        if det_score is not None and det_score < VIDEO_FRAME_MIN_DET_SCORE:
            continue
        if pose_yaw is not None and abs(pose_yaw) > VIDEO_FRAME_MAX_ABS_YAW:
            continue
        if pose_pitch is not None and abs(pose_pitch) > VIDEO_FRAME_MAX_ABS_PITCH:
            continue
        box = box_in_picture((top, right, bottom, left), width, height)
        if box is None:
            continue
        top, right, bottom, left = box
        crop = PIL.Image.fromarray(picture[top:bottom, left:right])
        sharpness = _crop_sharpness(crop)
        if sharpness is not None and sharpness < VIDEO_FRAME_MIN_SHARPNESS:
            continue
        found.append(
            FrameFace(
                seconds,
                crop,
                box,
                encoding,
                det_score=det_score,
                relative_size=relative_size(box, width, height),
                sharpness=sharpness,
                pose_yaw=pose_yaw,
                pose_pitch=pose_pitch,
            )
        )
    return found


def reencode_frame_faces(photo: Photo) -> int:
    """Re-encode preserved video non-first-frame faces whose encoding was cleared."""
    if photo.main_file is None or on_wrong_drive(photo.owner_id, photo.main_file.path):
        return 0
    pending = list(
        Face.objects.filter(
            photo=photo,
            video_time__isnull=False,
            deleted=False,
            encoding="",
        ).order_by("video_time", "id")
    )
    if not pending:
        return 0
    by_time: dict[float, list[Face]] = {}
    for face in pending:
        assert face.video_time is not None
        by_time.setdefault(face.video_time, []).append(face)

    updated = 0
    model = face_model_name()
    with tempfile.TemporaryDirectory(prefix="librephotos-reencode-frames-") as folder:
        for index, (seconds, group) in enumerate(by_time.items()):
            frame_path = os.path.join(folder, f"{index}-reencode.jpg")
            try:
                frames.grab_frame(
                    photo.main_file.path,
                    seconds,
                    frame_path,
                    photo.video_color_transfer,
                )
            except frames.FrameError as error:
                logger.warning(
                    "video %s: cannot grab frame at %.1f s for reencode: %s",
                    photo.image_hash,
                    seconds,
                    error,
                )
                continue
            boxes = [
                (
                    face.location_top,
                    face.location_right,
                    face.location_bottom,
                    face.location_left,
                )
                for face in group
            ]
            encodings = get_face_encodings(frame_path, boxes)
            for face, enc in zip(group, encodings):
                if enc is None:
                    Face.objects.filter(pk=face.pk).update(unmatched_by=model)
                else:
                    Face.objects.filter(pk=face.pk).update(
                        encoding=enc.tobytes().hex(), unmatched_by=""
                    )
                    updated += 1
    return updated
