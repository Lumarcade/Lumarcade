from __future__ import annotations

import math
import os
from http import HTTPStatus

import numpy as np
import numpy.typing as npt
from PIL import Image, UnidentifiedImageError

from librephotos.env import data_models_root
from service._common import (
    create_app,
    error_text,
    json_fields,
    logger,
    serve_forever,
)
from service._web import ResponseReturnValue
from service.face_recognition.face_analysis import (
    Face,
    FaceAnalysis,
    FaceModelPackMissingError,
)
from service.onnx_session import active_device

face_analysis_models: dict[str, FaceAnalysis] = {}
DEFAULT_MODEL_NAME = "antelopev2"
# How much a requested region (drawn by hand, or read from XMP) must overlap a
# detected face to take its embedding. A drawn box is looser than the
# detector's, so this is well below 1; a neighbour's face shares far less.
MIN_FACE_MATCH_IOU = 0.3
FACE_MODEL_ROOT = os.path.join(data_models_root(), "face_recognition")
SUPPORTED_FACE_MODELS = {
    "antelopev2",
    "buffalo_l",
    "buffalo_m",
    "buffalo_s",
    "buffalo_sc",
}

log = logger("face_recognition")
app = create_app(
    "face_recognition",
    unload=face_analysis_models.clear,
    is_loaded=lambda: bool(face_analysis_models),
    device=lambda: active_device() if face_analysis_models else None,
)


def _normalize_model_name(model_name: str | None) -> str:
    if model_name is not None and model_name in SUPPORTED_FACE_MODELS:
        return model_name
    return DEFAULT_MODEL_NAME


def _get_face_analysis(model_name: str | None) -> FaceAnalysis:
    model_name = _normalize_model_name(model_name)
    if model_name not in face_analysis_models:
        face_analysis_models[model_name] = FaceAnalysis(
            os.path.join(FACE_MODEL_ROOT, "models", model_name)
        )
    return face_analysis_models[model_name]


def _to_face_location(bbox: npt.NDArray[np.floating]) -> tuple[int, int, int, int]:
    left, top, right, bottom = bbox
    return (
        int(round(top)),
        int(round(right)),
        int(round(bottom)),
        int(round(left)),
    )


def _iou(
    face_location: tuple[int, int, int, int],
    detected_location: tuple[int, int, int, int],
) -> float:
    top = max(face_location[0], detected_location[0])
    right = min(face_location[1], detected_location[1])
    bottom = min(face_location[2], detected_location[2])
    left = max(face_location[3], detected_location[3])

    width = max(0, right - left)
    height = max(0, bottom - top)
    intersection = width * height

    if intersection == 0:
        return 0.0

    face_area = (face_location[1] - face_location[3]) * (
        face_location[2] - face_location[0]
    )
    detected_area = (detected_location[1] - detected_location[3]) * (
        detected_location[2] - detected_location[0]
    )
    union = face_area + detected_area - intersection
    if union <= 0:
        return 0.0
    return intersection / union


def _find_best_face_match(
    face_locations: list[tuple[int, int, int, int]], detected_faces: list[Face]
) -> list[Face | None]:
    """The detected face at each requested location, None where there is none.

    One entry per location, in order. A location no detected face overlaps by
    MIN_FACE_MATCH_IOU is left unmatched rather than handed whichever face is
    left: its embedding would file the region under somebody else.
    """
    matches: list[Face | None] = []
    remaining_indices = set(range(len(detected_faces)))

    for face_location in face_locations:
        best_index: int | None = None
        best_score = MIN_FACE_MATCH_IOU
        for detected_index in remaining_indices:
            score = _iou(
                face_location, _to_face_location(detected_faces[detected_index].bbox)
            )
            if score >= best_score:
                best_score = score
                best_index = detected_index

        if best_index is None:
            matches.append(None)
            continue

        remaining_indices.discard(best_index)
        matches.append(detected_faces[best_index])

    return matches


def _model_missing(error: FaceModelPackMissingError) -> ResponseReturnValue:
    log.warning("%s", error)
    return {"error": error_text(error)}, HTTPStatus.FAILED_DEPENDENCY


def _to_bgr_array(picture: Image.Image) -> npt.NDArray[np.uint8]:
    # PIL opens images in RGB; FaceAnalysis / blob_from_images expects BGR (cv2 order)
    # and swaps channels back to RGB before feeding SCRFD and ArcFaceONNX.
    return np.ascontiguousarray(np.array(picture.convert("RGB"))[..., ::-1])


def _estimate_pose(kps: object) -> dict[str, float] | None:
    """Lightweight 5-point landmark pose estimate (yaw, pitch in degrees)."""
    if kps is None:
        return None
    pts = np.asarray(kps, dtype=np.float64)
    if pts.shape != (5, 2) or not np.all(np.isfinite(pts)):
        return None
    le, re, nose, lm, rm = pts[0], pts[1], pts[2], pts[3], pts[4]
    eye_vec = re - le
    eye_dist = float(np.hypot(eye_vec[0], eye_vec[1]))
    if eye_dist < 1e-3:
        return None
    ux = eye_vec / eye_dist
    uy = np.array([-ux[1], ux[0]], dtype=np.float64)
    eye_mid = 0.5 * (le + re)
    mouth_mid = 0.5 * (lm + rm)
    if float(np.dot(mouth_mid - eye_mid, uy)) < 0:
        uy = -uy
    face_h = float(np.dot(mouth_mid - eye_mid, uy))
    if face_h < 1e-3:
        return None
    dx_norm = float(np.dot(nose - eye_mid, ux)) / (0.5 * eye_dist)
    yaw = math.degrees(math.asin(float(np.clip(dx_norm, -1.0, 1.0))))
    nose_ratio = float(np.dot(nose - eye_mid, uy)) / face_h
    dy_norm = (nose_ratio - 0.5) * 2.0
    pitch = math.degrees(math.asin(float(np.clip(dy_norm, -1.0, 1.0))))
    return {"yaw": round(yaw, 2), "pitch": round(pitch, 2)}


@app.route("/face-encodings", methods=["POST"])
def create_face_encodings() -> ResponseReturnValue:
    source, face_locations, model_name = json_fields(
        "source", "face_locations", model_name=None
    )

    try:
        image = _to_bgr_array(Image.open(source))
        face_analysis = _get_face_analysis(model_name)
        detected_faces = face_analysis.get(image)
        matched_faces = _find_best_face_match(face_locations, detected_faces)
        face_encodings_list = [
            None if face is None else face.embedding.tolist() for face in matched_faces
        ]
    except FaceModelPackMissingError as exc:
        return _model_missing(exc)
    except Exception as exc:
        log.error("error creating face_encodings for %s: %r", source, exc)
        return {"error": error_text(exc)}, 500

    matched = sum(encoding is not None for encoding in face_encodings_list)
    log.info("created face_encodings=%s/%s", matched, len(face_encodings_list))
    return {"encodings": face_encodings_list}, 200


@app.route("/face-locations", methods=["POST"])
def create_face_locations() -> ResponseReturnValue:
    source, model_name = json_fields("source", model_name=None)

    try:
        picture = Image.open(source)
    except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
        # Not a picture this service can read: asking again gives the same
        # answer, so the backend marks the photo scanned instead of retrying
        # it on every Scan Faces (#2199). Every other failure is a 500.
        log.error("cannot read %s: %s", source, exc)
        return {"error": str(exc)}, 422

    try:
        image = _to_bgr_array(picture)
        face_analysis = _get_face_analysis(model_name)
        faces = face_analysis.get(image)
        face_locations = [_to_face_location(face.bbox) for face in faces]
        # get() has already run recognition on every face it found. Handing
        # the embeddings back saves a /face-encodings call per face, each of
        # which ran detection and recognition over the whole picture again.
        face_encodings = [face.embedding.tolist() for face in faces]
        det_scores = [float(face.det_score) for face in faces]
        poses = [_estimate_pose(getattr(face, "kps", None)) for face in faces]
    except FaceModelPackMissingError as exc:
        return _model_missing(exc)
    except Exception as exc:
        log.error("error creating face_locations for %s: %r", source, exc)
        return {"error": error_text(exc)}, 500

    log.info("created face_location=%s", face_locations)
    return {
        "face_locations": face_locations,
        "encodings": face_encodings,
        "det_scores": det_scores,
        "poses": poses,
    }, 200


def serve() -> None:
    serve_forever(app, "face_recognition")


if __name__ == "__main__":
    serve()
