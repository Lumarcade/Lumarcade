"""Score existing previews only. Missing images and uncertain landmarks are unknown."""
import hashlib
import math
from functools import lru_cache
from pathlib import Path

from api.faces.sharpness import sharpness_of
from api.optional_components.manager import component_dir
from api.optional_components.registry import COMPONENTS, LANDMARK_SHA256


def preview_bytes(field):
    if field:
        try:
            with field.storage.open(field.name, "rb") as stream:
                return stream.read()
        except (OSError, ValueError):
            pass
    return b""


def sharpness(photo):
    thumb = getattr(photo, "thumbnail", None)
    if thumb:
        for preview in (thumb.square_thumbnail, thumb.square_thumbnail_250, thumb.thumbnail_big):
            value = sharpness_of(preview_bytes(preview))
            if value is not None:
                return value
    return None


@lru_cache(maxsize=1)
def _load(path: Path, modified: int):
    import onnxruntime as ort

    model = path.read_bytes()
    if hashlib.sha256(model).hexdigest() != LANDMARK_SHA256:
        return None
    return ort.InferenceSession(model, providers=["CPUExecutionProvider"])


def detector():
    try:
        spec = COMPONENTS["portrait_landmarks"]
        path = component_dir(spec.id) / spec.binary_relpath
        return _load(path, path.stat().st_mtime_ns)
    except Exception:
        # Optional runtime missing, uninstalled concurrently or incompatible model.
        return None


def eye_pose(points):
    """MediaPipe eye opening / width, roll and nose displacement from eye midpoint."""
    def distance(a, b):
        return math.dist(points[a][:2], points[b][:2])

    widths = distance(33, 133), distance(362, 263)
    if min(widths) < 5:
        return None
    opening = min(
        (distance(159, 145) + distance(158, 153)) / (2 * widths[0]),
        (distance(386, 374) + distance(385, 380)) / (2 * widths[1]),
    )
    x, y = points[33][:2]
    dx, dy = points[263][0] - x, points[263][1] - y
    span = math.hypot(dx, dy)
    if span < 20:
        return None
    nose = ((points[1][0] - x) * dx + (points[1][1] - y) * dy) / span**2
    return opening < 0.16, abs(dy) > 0.42 * span or abs(nose - 0.5) > 0.23


def inspect_face(session, face):
    try:
        import cv2
        import numpy as np

        data = preview_bytes(face.image)
        if not data:
            return None
        crop = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if crop is None:
            return None
        rgb = cv2.resize(crop, (256, 256))[:, :, ::-1].astype(np.float32) / 255
        mesh, presence = session.run(["Identity", "Identity_1"], {"input_12": rgb[None]})
        if presence.item() > 0 and np.isfinite(mesh).all():
            return eye_pose(mesh.reshape(478, 3).tolist())
    except Exception:
        # A single failed crop must never prevent a review.
        return None
    return None


def score(photo, session):
    frame = sharpness(photo)
    faces = list(photo.faces.all())
    values = [face.sharpness for face in faces if face.sharpness is not None]
    portrait = sum(values) / len(values) if values else None
    checks = [inspect_face(session, face) for face in faces] if session is not None else []
    known = [result for result in checks if result is not None]
    closed = any(result[0] for result in known)
    tilted = any(result[1] for result in known)
    # Saturation prevents noise or a single very sharp background dominating a portrait.
    total = 60 * (frame or 0) / (150 + (frame or 0)) + 40 * (portrait or 0) / (150 + (portrait or 0))
    complete = bool(faces) and len(known) == len(faces)
    return total - 40 * closed - 25 * tilted, frame, portrait, complete and not closed, complete and not tilted


def recommend(photos):
    session = detector()
    ranked = [(photo, score(photo, session)) for photo in photos]
    ranked.sort(key=lambda row: (row[1][0], row[0].size or 0), reverse=True)
    best, (_, frame, portrait, eyes, straight) = ranked[0]
    runner = ranked[1][1]
    reasons = []
    if frame is not None and runner[1] is not None and frame > runner[1]:
        reasons.append("sharp")
    if portrait is not None and runner[2] is not None and portrait > runner[2]:
        reasons.append("portrait")
    if eyes:
        reasons.append("open")
    if straight:
        reasons.append("straight")
    return {
        "best": best.pk,
        "members": [photo.pk for photo in photos],
        "reasons": reasons or ["overall" if ranked[0][1][0] > runner[0] else "tie"],
        "enhanced": session is not None,
    }
