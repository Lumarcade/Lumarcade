"""Private-space (8001) sandbox tools: zero DB migrations, zero leaks to 8000.

All metadata generated here (manual OCR text, manual local AIGC review signals)
is stored exclusively in ``<BASE_DATA>/vault/<owner_id>/sandbox_meta.json``.
Cleaned images (watermark removal) and AI-restored files are stored directly
under the owner's vault directory as standalone ``VaultItem`` rows (``photo=None``,
``source_path=""``) so they never touch ``G:\\`` or the main library ``Photo``
table. Vault AI restore job status lives in memory rather than ``LongRunningJob``
so the 8000 job history never sees private filenames or thumbnails.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import random
import shutil
import tempfile
import threading
import uuid
from collections import defaultdict
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from django.utils import timezone
from PIL import Image

from api.ai_restore import comfyui_client, comfyui_launcher, config, processor
from api.duplicates.perceptual_hash import (
    DEFAULT_HAMMING_THRESHOLD,
    calculate_perceptual_hash,
    hamming_distance,
)
from api.models.photo_ocr import PhotoOcr
from api.models.user import User
from api.review import visual_detectors
from api.review.aigc_metadata import detect_aigc_metadata
from api.review.visual_detectors import AIGC_COMPONENT_ID
from api.vault import storage
from api.vault import thumbnails as vault_thumbnails
from api.vault.models import VaultItem
from api.video.frame_pipeline import extracted_video_frames, parse_video_duration

logger = logging.getLogger(__name__)

META_FILENAME = "sandbox_meta.json"
_SUPPORTED_SAVE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
_OCR_MIN_CONFIDENCE = 0.6
_OCR_TIMEOUT_SECONDS = 120
_MAX_OCR_TEXT = 20000

_META_LOCKS_GUARD = threading.Lock()
_META_LOCKS: dict[int, threading.Lock] = {}

_RESTORE_JOBS_LOCK = threading.Lock()
_VAULT_RESTORE_JOBS: dict[str, dict[str, Any]] = {}


def _meta_lock(owner_id: int) -> threading.Lock:
    with _META_LOCKS_GUARD:
        lock = _META_LOCKS.get(owner_id)
        if lock is None:
            lock = threading.Lock()
            _META_LOCKS[owner_id] = lock
        return lock


def _meta_path(owner_id: int) -> Path:
    root = storage.owner_root(owner_id).resolve()
    path = (root / META_FILENAME).resolve()
    if root not in path.parents:
        raise ValueError("vault sandbox metadata path escapes its owner directory")
    return path


def _empty_meta() -> dict[str, dict[str, dict[str, Any]]]:
    return {"ocr": {}, "review": {}}


def load_sandbox_meta(owner_id: int) -> dict[str, dict[str, dict[str, Any]]]:
    """Read the owner's private sandbox metadata JSON without ever leaking outside vault."""
    path = _meta_path(owner_id)
    if not path.is_file():
        return _empty_meta()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        logger.warning("vault: unreadable sandbox_meta.json for owner %s", owner_id)
        return _empty_meta()
    if not isinstance(raw, dict):
        return _empty_meta()
    ocr = raw.get("ocr") if isinstance(raw.get("ocr"), dict) else {}
    review = raw.get("review") if isinstance(raw.get("review"), dict) else {}
    return {"ocr": dict(ocr), "review": dict(review)}


def update_sandbox_meta(
    owner_id: int,
    mutator: Callable[[dict[str, dict[str, dict[str, Any]]]], None],
) -> dict[str, dict[str, dict[str, Any]]]:
    """Atomically mutate ``sandbox_meta.json`` under a per-owner lock."""
    with _meta_lock(owner_id):
        meta = load_sandbox_meta(owner_id)
        mutator(meta)
        root = storage.owner_root(owner_id)
        root.mkdir(parents=True, exist_ok=True)
        target = _meta_path(owner_id)
        fd, tmp_name = tempfile.mkstemp(prefix=".sandbox_meta_", suffix=".tmp", dir=str(root))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(meta, handle, ensure_ascii=False)
            os.replace(tmp_name, target)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return meta


def _item_duration_seconds(item: VaultItem) -> float | None:
    if item.media_type != VaultItem.VIDEO or not item.photo_id:
        return None
    photo = getattr(item, "photo", None)
    raw = getattr(photo, "video_length", None) if photo is not None else None
    if not raw:
        return None
    try:
        parsed = parse_video_duration(raw)
    except Exception:
        return None
    return float(parsed) if parsed and parsed > 0 else None


def _file_md5(path: Path) -> str | None:
    try:
        digest = hashlib.md5()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return None


def _effective_size(item: VaultItem) -> int:
    if item.size and item.size > 0:
        return int(item.size)
    try:
        path = storage.item_file_path(item)
        return int(path.stat().st_size) if path.is_file() else 0
    except OSError:
        return 0


def _recommended_keep_id(items: list[VaultItem]) -> int:
    # Largest file wins; tie-break by earliest created_at, then smallest pk.
    best = min(
        items,
        key=lambda item: (-_effective_size(item), item.created_at, item.pk),
    )
    return int(best.pk)


def find_vault_duplicates(
    user: User,
    *,
    threshold: int = DEFAULT_HAMMING_THRESHOLD,
    include_visual: bool = True,
) -> dict[str, Any]:
    """Find exact (size+MD5) and visual (pHash) duplicates strictly inside ``user``'s vault."""
    clamped_threshold = max(0, min(20, int(threshold)))
    items = list(
        VaultItem.objects.owned_by(user)
        .filter(trashed_at__isnull=True)
        .select_related("photo")
        .order_by("created_at", "id")
    )

    groups: list[dict[str, Any]] = []
    exact_item_ids: set[int] = set()

    size_buckets: dict[int, list[VaultItem]] = defaultdict(list)
    for item in items:
        size = _effective_size(item)
        if size > 0:
            size_buckets[size].append(item)

    for size, bucket in size_buckets.items():
        if len(bucket) < 2:
            continue
        md5_buckets: dict[str, list[VaultItem]] = defaultdict(list)
        for item in bucket:
            try:
                path = storage.item_file_path(item)
            except ValueError:
                continue
            if not path.is_file():
                continue
            digest = _file_md5(path)
            if digest:
                md5_buckets[digest].append(item)
        for digest, matches in md5_buckets.items():
            if len(matches) < 2:
                continue
            exact_item_ids.update(m.pk for m in matches)
            keep_id = _recommended_keep_id(matches)
            groups.append(
                {
                    "group_id": f"exact:{digest}",
                    "match_type": "exact",
                    "recommended_keep_id": keep_id,
                    "items": matches,
                    "total_size": size * len(matches),
                    "reclaimable_size": size * (len(matches) - 1),
                }
            )

    if include_visual:
        visual_candidates: list[tuple[VaultItem, str]] = []
        for item in items:
            if item.media_type != VaultItem.PHOTO or item.pk in exact_item_ids:
                continue
            phash_value: str | None = None
            photo = getattr(item, "photo", None)
            if photo is not None and getattr(photo, "perceptual_hash", None):
                phash_value = str(photo.perceptual_hash)
            else:
                try:
                    tpath = storage.thumb_path(item.owner_id, item.stored_name)
                    candidate = tpath if tpath.is_file() else storage.item_file_path(item)
                    if candidate.is_file():
                        phash_value = calculate_perceptual_hash(str(candidate))
                except ValueError:
                    phash_value = None
            if phash_value:
                visual_candidates.append((item, phash_value))

        # Union-Find clustering on pHash Hamming distance <= clamped_threshold.
        n = len(visual_candidates)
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
            _, h1 = visual_candidates[i]
            for j in range(i + 1, n):
                _, h2 = visual_candidates[j]
                if hamming_distance(h1, h2) <= clamped_threshold:
                    union(i, j)

        clusters: dict[int, list[VaultItem]] = defaultdict(list)
        for idx, (item, _) in enumerate(visual_candidates):
            clusters[find(idx)].append(item)

        for cluster in clusters.values():
            if len(cluster) < 2:
                continue
            cluster.sort(key=lambda item: (item.created_at, item.pk))
            keep_id = _recommended_keep_id(cluster)
            total_size = sum(_effective_size(item) for item in cluster)
            keep_size = next((_effective_size(i) for i in cluster if i.pk == keep_id), 0)
            groups.append(
                {
                    "group_id": f"visual:{min(i.pk for i in cluster)}",
                    "match_type": "visual",
                    "recommended_keep_id": keep_id,
                    "items": cluster,
                    "total_size": total_size,
                    "reclaimable_size": max(0, total_size - keep_size),
                }
            )

    total_reclaimable = sum(int(g["reclaimable_size"]) for g in groups)
    return {
        "groups": groups,
        "total_groups": len(groups),
        "total_reclaimable_size": total_reclaimable,
    }


def resolve_vault_duplicates(
    user: User,
    *,
    trash_ids: list[int],
    keep_id: int | None = None,
) -> int:
    """Move redundant vault items into the private trash only (never main library trash)."""
    safe_ids = [int(i) for i in trash_ids if keep_id is None or int(i) != int(keep_id)]
    if not safe_ids:
        return 0
    return (
        VaultItem.objects.owned_by(user)
        .filter(pk__in=safe_ids, trashed_at__isnull=True)
        .update(trashed_at=timezone.now())
    )


def save_vault_cleaned_image(
    user: User,
    source_item: VaultItem,
    cleaned_rgb: Image.Image,
) -> VaultItem:
    """Persist a watermark-cleaned image strictly as a standalone ``VaultItem`` inside vault."""
    src_name = Path(source_item.name or "image.jpg")
    ext = src_name.suffix.lower()
    if ext not in _SUPPORTED_SAVE_EXTS:
        ext = ".jpg"
    stem = src_name.stem or "image"
    new_name = f"{stem}_clean{ext}"[:255]

    new_item = VaultItem.objects.create(
        album=source_item.album,
        owner=user,
        name=new_name,
        media_type=VaultItem.PHOTO,
        size=0,
        photo=None,
        source_path="",
    )
    dest_path = storage.item_path(user.pk, new_item.stored_name)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        if ext in (".jpg", ".jpeg"):
            cleaned_rgb.save(dest_path, format="JPEG", quality=95)
        elif ext == ".png":
            cleaned_rgb.save(dest_path, format="PNG")
        elif ext == ".webp":
            cleaned_rgb.save(dest_path, format="WEBP", quality=95)
        else:
            cleaned_rgb.save(dest_path, format="JPEG", quality=95)
        new_item.size = dest_path.stat().st_size
        new_item.save(update_fields=["size"])
    except Exception:
        dest_path.unlink(missing_ok=True)
        new_item.delete()
        raise

    try:
        vault_thumbnails.make(new_item, str(dest_path))
    except Exception:
        logger.warning("vault: thumbnail generation deferred for cleaned item %s", new_item.pk)

    return new_item


def _update_restore_job(job_id: str, **updates: Any) -> None:
    with _RESTORE_JOBS_LOCK:
        entry = _VAULT_RESTORE_JOBS.get(job_id)
        if entry is not None:
            entry.update(updates)


def get_vault_ai_restore_job(user: User, job_id: str) -> dict[str, Any] | None:
    with _RESTORE_JOBS_LOCK:
        entry = _VAULT_RESTORE_JOBS.get(job_id)
        if entry is None or entry.get("owner_id") != user.pk:
            return None
        return {
            "job_id": entry["job_id"],
            "item_id": entry["item_id"],
            "finished": bool(entry["finished"]),
            "failed": bool(entry["failed"]),
            "cancelled": bool(entry["cancelled"]),
            "progress_current": int(entry["progress_current"]),
            "progress_target": int(entry["progress_target"]),
            "progress_step": entry["progress_step"],
            "result": dict(entry.get("result") or {}),
            "error": entry.get("error"),
        }


def run_vault_ai_restore_job(
    user_id: int,
    item_id: int,
    params: dict[str, Any],
    job_id: str,
) -> None:
    """Execute one ComfyUI AI restore strictly inside vault storage without ``LongRunningJob``."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="lumarcade_vault_restore_"))
    try:
        comfyui_launcher.touch_comfyui_activity()
        cfg = config.load_config()
        if not cfg.get("enabled"):
            raise RuntimeError("AI Restore is disabled in admin settings.")
        comfy_url = config.validate_comfyui_url(str(cfg["comfyui_url"]))
        ready = comfyui_launcher.ensure_comfyui_running()
        if not ready.get("ready"):
            raise RuntimeError(str(ready.get("error") or "ComfyUI unavailable"))
        template = config.get_effective_workflow(cfg)
        comfyui_client.check_workflow(comfy_url, template)
        timeout_seconds = int(cfg.get("timeout_seconds") or 600)

        user = User.objects.get(pk=user_id)
        item = VaultItem.objects.owned_by(user).get(pk=item_id)
        src_path = storage.item_file_path(item)
        if not src_path.is_file():
            raise RuntimeError("Source vault media file is missing.")
        is_video = item.media_type == VaultItem.VIDEO

        _update_restore_job(job_id, progress_current=1, progress_step="Preparing media and mask")

        resolution = int(params.get("resolution") or cfg["default_resolution"])
        fps = int(params.get("fps") or cfg["default_fps"])
        frames = int(params.get("frames") or cfg["default_frames"]) if is_video else 1
        start_time = max(0.0, float(params.get("start_time") or 0.0))
        region = processor.clamp_region(params.get("region"))
        prompt = str(params.get("prompt") or cfg["default_prompt"]).strip()
        negative_prompt = str(
            params.get("negative_prompt") or cfg["default_negative_prompt"]
        ).strip()
        seed = int(params.get("seed") or random.randint(1, 2**31 - 1))

        width, height, duration = processor.probe_media_dimensions(src_path, is_video)
        if is_video:
            clip_duration = max(0.2, frames / max(1, fps))
            if duration > 0 and start_time >= duration:
                start_time = max(0.0, duration - clip_duration)
            media_to_upload = tmp_dir / "input_clip.mp4"
            processor.extract_video_clip(src_path, start_time, clip_duration, fps, media_to_upload)
        else:
            media_to_upload = tmp_dir / f"input{src_path.suffix or '.png'}"
            shutil.copy2(src_path, media_to_upload)

        mask_path, box_px = processor.generate_mask_png(width, height, region, tmp_dir / "mask.png")

        _update_restore_job(job_id, progress_current=2, progress_step="Uploading to ComfyUI")
        uploaded_media = comfyui_client.upload_file(
            comfy_url, media_to_upload, f"{job_id}_{media_to_upload.name}"
        )
        uploaded_mask = comfyui_client.upload_file(comfy_url, mask_path, f"{job_id}_mask.png")

        _update_restore_job(job_id, progress_current=3, progress_step="Submitting workflow")
        rendered = processor.render_workflow(
            template,
            {
                "INPUT_MEDIA": uploaded_media,
                "MASK_IMAGE": uploaded_mask,
                "PROMPT": prompt,
                "NEGATIVE_PROMPT": negative_prompt,
                "WIDTH": resolution,
                "HEIGHT": resolution,
                "FRAMES": frames,
                "FPS": fps,
                "SEED": seed,
                "BOX_X": box_px["x"],
                "BOX_Y": box_px["y"],
                "BOX_W": box_px["w"],
                "BOX_H": box_px["h"],
            },
        )
        prompt_id = comfyui_client.queue_prompt(comfy_url, rendered, job_id)

        _update_restore_job(job_id, progress_current=4, progress_step="Running AI restoration")
        output_info = comfyui_client.poll_until_done(
            comfy_url,
            prompt_id,
            timeout_seconds,
            job_id=job_id,
        )

        _update_restore_job(job_id, progress_current=5, progress_step="Saving restored file")
        out_name = str(output_info.get("filename") or "")
        out_suffix = Path(out_name).suffix or (".mp4" if is_video else ".png")
        tmp_out = tmp_dir / f"restored{out_suffix}"
        comfyui_client.download_output(comfy_url, output_info, tmp_out)

        stem = Path(item.name or "item").stem or "item"
        new_item = VaultItem.objects.create(
            album=item.album,
            owner=user,
            name=f"{stem}_restored{out_suffix}"[:255],
            media_type=item.media_type,
            size=0,
            photo=None,
            source_path="",
        )
        dest_path = storage.item_path(user.pk, new_item.stored_name)
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(tmp_out, dest_path)
            new_item.size = dest_path.stat().st_size
            new_item.save(update_fields=["size"])
        except Exception:
            dest_path.unlink(missing_ok=True)
            new_item.delete()
            raise

        try:
            vault_thumbnails.make(new_item, str(dest_path))
        except Exception:
            logger.warning("vault: thumbnail generation deferred for restored item %s", new_item.pk)

        _update_restore_job(
            job_id,
            finished=True,
            failed=False,
            progress_current=5,
            progress_step="Done",
            result={
                "source_item_id": item.pk,
                "restored_item_id": new_item.pk,
                "output_filename": new_item.name,
                "resolution": resolution,
                "frames": frames,
            },
            error=None,
        )
    except Exception as exc:
        logger.exception("vault: AI restore job %s failed", job_id)
        _update_restore_job(
            job_id,
            finished=True,
            failed=True,
            error=str(exc),
        )
    finally:
        comfyui_launcher.touch_comfyui_activity()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def start_vault_ai_restore(
    user: User,
    item: VaultItem,
    body: dict[str, Any],
    *,
    run_async: bool = True,
) -> dict[str, Any]:
    """Validate parameters and queue an in-memory vault AI restore job."""
    cfg = config.load_config()
    if not cfg.get("enabled"):
        raise ValueError("AI Restore is currently disabled.")

    region_raw = body.get("region")
    if region_raw is not None and not isinstance(region_raw, dict):
        raise ValueError("region must be an object.")
    region = processor.clamp_region(region_raw)

    resolution = int(body.get("resolution") or cfg["default_resolution"])
    if resolution not in config.ALLOWED_RESOLUTIONS:
        raise ValueError(f"resolution must be one of {config.ALLOWED_RESOLUTIONS}.")
    frames = int(body.get("frames") or cfg["default_frames"])
    if frames < 1 or frames > 241:
        raise ValueError("frames must be between 1 and 241.")
    fps = int(body.get("fps") or cfg["default_fps"])
    if fps < 1 or fps > 60:
        raise ValueError("fps must be between 1 and 60.")
    start_time = float(body.get("start_time") or 0.0)
    if start_time < 0:
        raise ValueError("start_time must be non-negative.")

    params: dict[str, Any] = {
        "region": region,
        "resolution": resolution,
        "frames": frames,
        "fps": fps,
        "start_time": start_time,
        "prompt": str(body.get("prompt") or cfg["default_prompt"]).strip(),
        "negative_prompt": str(
            body.get("negative_prompt") or cfg["default_negative_prompt"]
        ).strip(),
    }
    if body.get("seed") is not None:
        params["seed"] = int(body["seed"])

    job_id = str(uuid.uuid4())
    with _RESTORE_JOBS_LOCK:
        _VAULT_RESTORE_JOBS[job_id] = {
            "job_id": job_id,
            "owner_id": user.pk,
            "item_id": item.pk,
            "finished": False,
            "failed": False,
            "cancelled": False,
            "progress_current": 0,
            "progress_target": 5,
            "progress_step": "Queued",
            "result": {},
            "error": None,
        }

    if run_async:
        worker = threading.Thread(
            target=run_vault_ai_restore_job,
            args=(user.pk, item.pk, params, job_id),
            daemon=True,
            name=f"vault-ai-restore-{job_id[:8]}",
        )
        worker.start()
    else:
        run_vault_ai_restore_job(user.pk, item.pk, params, job_id)

    return {"job_id": job_id}


def extract_ocr_text_for_file(image_path: str) -> str | None:
    """Invoke the local OCR sidecar for one vault image path without writing to DB."""
    from api.directory_watcher.processing_jobs import active_ocr_model
    from api.runtime import sidecars

    ocr_model = active_ocr_model()
    if ocr_model is None:
        return None
    request_payload: dict[str, Any] = {
        "image_path": image_path,
        "min_confidence": _OCR_MIN_CONFIDENCE,
        "model": ocr_model,
    }
    response = sidecars.post("ocr", "/ocr", json=request_payload, timeout=_OCR_TIMEOUT_SECONDS)
    data = response.json()
    text = str(data.get("text") or "")
    return text[:_MAX_OCR_TEXT]


def _make_snippet(text: str, term: str) -> str:
    collapsed = " ".join(text.split())
    if not collapsed:
        return ""
    if term:
        pos = collapsed.lower().find(term.lower())
        start = max(0, pos - 40) if pos >= 0 else 0
    else:
        start = 0
    return collapsed[start : start + 180]


def list_vault_ocr(
    user: User,
    *,
    q: str = "",
    album_id: int | None = None,
    page: int = 1,
    page_size: int = 48,
) -> dict[str, Any]:
    """Search extracted OCR text strictly inside ``user``'s private space."""
    items_qs = (
        VaultItem.objects.owned_by(user)
        .filter(trashed_at__isnull=True)
        .select_related("photo")
        .order_by("-created_at", "-id")
    )
    if album_id is not None:
        items_qs = items_qs.filter(album_id=album_id)
    items = list(items_qs)
    meta = load_sandbox_meta(user.pk)
    ocr_map = meta["ocr"]

    # Read-only fallback to existing PhotoOcr rows for referenced items.
    photo_ids = [item.photo_id for item in items if item.photo_id and str(item.pk) not in ocr_map]
    fallback_ocr: dict[object, str] = {}
    if photo_ids:
        for photo_id, text in PhotoOcr.objects.filter(photo_id__in=photo_ids).values_list(
            "photo_id", "text"
        ):
            if text:
                fallback_ocr[photo_id] = str(text)

    term = q.strip()[:200]
    term_lower = term.lower()
    scanned_count = 0
    matched: list[dict[str, Any]] = []

    for item in items:
        entry = ocr_map.get(str(item.pk))
        if isinstance(entry, dict):
            scanned_count += 1
            text = str(entry.get("text") or "")
            scanned_at = entry.get("scanned_at")
        elif item.photo_id in fallback_ocr:
            scanned_count += 1
            text = fallback_ocr[item.photo_id]
            scanned_at = None
        else:
            continue

        stripped = text.strip()
        if not stripped:
            continue
        if term_lower and term_lower not in stripped.lower():
            continue
        matched.append(
            {
                "item": item,
                "snippet": _make_snippet(stripped, term),
                "scanned_at": scanned_at,
            }
        )

    total = len(matched)
    safe_page = max(1, int(page))
    safe_size = max(1, min(200, int(page_size)))
    start = (safe_page - 1) * safe_size
    page_rows = matched[start : start + safe_size]
    return {
        "rows": page_rows,
        "total": total,
        "scanned_count": scanned_count,
        "unscanned_count": max(0, len(items) - scanned_count),
        "has_more": (start + len(page_rows)) < total,
    }


def scan_vault_ocr(
    user: User,
    *,
    item_ids: list[int] | None = None,
    album_id: int | None = None,
    limit: int = 20,
    force: bool = False,
) -> dict[str, Any]:
    """Manually run local OCR over non-trashed vault photos and write only to ``sandbox_meta.json``."""
    qs = VaultItem.objects.owned_by(user).filter(
        trashed_at__isnull=True, media_type=VaultItem.PHOTO
    )
    if album_id is not None:
        qs = qs.filter(album_id=album_id)
    if item_ids:
        qs = qs.filter(pk__in=item_ids)
    candidates = list(qs.order_by("-created_at", "-id"))

    meta = load_sandbox_meta(user.pk)
    ocr_map = meta["ocr"]
    targets = [
        item for item in candidates if force or str(item.pk) not in ocr_map
    ][: max(1, min(100, int(limit)))]

    updates: dict[str, dict[str, Any]] = {}
    scanned = 0
    errors = 0
    now_iso = datetime.now(tz=timezone.get_current_timezone()).isoformat()

    for item in targets:
        try:
            path = storage.item_file_path(item)
            if not path.is_file():
                continue
            text = extract_ocr_text_for_file(str(path))
            if text is None:
                # OCR model unavailable; stop early without recording empty failure.
                break
            updates[str(item.pk)] = {"text": text, "scanned_at": now_iso}
            scanned += 1
        except Exception:
            logger.warning("vault: OCR scan failed for item %s", item.pk, exc_info=True)
            errors += 1

    if updates:
        update_sandbox_meta(user.pk, lambda m: m["ocr"].update(updates))

    total_scanned = len(ocr_map) + len([k for k in updates if k not in ocr_map])
    remaining = max(0, len([i for i in candidates if str(i.pk) not in ocr_map and str(i.pk) not in updates]))
    return {
        "scanned": scanned,
        "errors": errors,
        "remaining": remaining,
        "total_scanned": total_scanned,
    }


def list_vault_review(
    user: User,
    *,
    review_status: str = "pending",
    min_score: float = 0.30,
    album_id: int | None = None,
    page: int = 1,
    page_size: int = 48,
) -> dict[str, Any]:
    """List manual local AIGC review entries stored exclusively inside ``user``'s vault."""
    items_qs = (
        VaultItem.objects.owned_by(user)
        .filter(trashed_at__isnull=True)
        .order_by("-created_at", "-id")
    )
    if album_id is not None:
        items_qs = items_qs.filter(album_id=album_id)
    items = list(items_qs)
    meta = load_sandbox_meta(user.pk)
    review_map = meta["review"]

    safe_min = max(0.0, min(1.0, float(min_score)))
    scanned_count = 0
    rows: list[dict[str, Any]] = []

    for item in items:
        entry = review_map.get(str(item.pk))
        if not isinstance(entry, dict):
            continue
        scanned_count += 1
        score = entry.get("aigc_score")
        if score is None:
            continue
        score_f = float(score)
        status_val = str(entry.get("aigc_status") or "pending")
        if score_f < safe_min:
            continue
        if review_status != "all" and status_val != review_status:
            continue
        rows.append(
            {
                "item": item,
                "aigc_score": score_f,
                "aigc_source": str(entry.get("aigc_source") or ""),
                "aigc_status": status_val,
                "scanned_at": entry.get("scanned_at"),
            }
        )

    rows.sort(key=lambda r: (-float(r["aigc_score"]), -r["item"].pk))
    total = len(rows)
    safe_page = max(1, int(page))
    safe_size = max(1, min(200, int(page_size)))
    start = (safe_page - 1) * safe_size
    page_rows = rows[start : start + safe_size]
    return {
        "rows": page_rows,
        "total": total,
        "unscanned_count": max(0, len(items) - scanned_count),
        "aigc_model_installed": visual_detectors.is_model_installed(AIGC_COMPONENT_ID),
        "has_more": (start + len(page_rows)) < total,
    }


def scan_vault_review(
    user: User,
    *,
    item_ids: list[int] | None = None,
    album_id: int | None = None,
    limit: int = 20,
    force: bool = False,
) -> dict[str, Any]:
    """Manually run local AIGC detection (metadata + optional ONNX) on vault items only."""
    qs = (
        VaultItem.objects.owned_by(user)
        .filter(trashed_at__isnull=True)
        .select_related("photo")
    )
    if album_id is not None:
        qs = qs.filter(album_id=album_id)
    if item_ids:
        qs = qs.filter(pk__in=item_ids)
    candidates = list(qs.order_by("-created_at", "-id"))

    meta = load_sandbox_meta(user.pk)
    review_map = meta["review"]
    targets = [
        item for item in candidates if force or str(item.pk) not in review_map
    ][: max(1, min(100, int(limit)))]

    aigc_installed = visual_detectors.is_model_installed(AIGC_COMPONENT_ID)
    updates: dict[str, dict[str, Any]] = {}
    scanned = 0
    errors = 0
    now_iso = datetime.now(tz=timezone.get_current_timezone()).isoformat()

    try:
        for item in targets:
            try:
                src_path = storage.item_file_path(item)
                if not src_path.is_file():
                    continue
                score: float | None = None
                source = ""
                meta_score, meta_source = detect_aigc_metadata(str(src_path))
                if meta_score is not None:
                    score = float(meta_score)
                    source = meta_source

                if aigc_installed and score != 1.0:
                    thumb = storage.thumb_path(item.owner_id, item.stored_name)
                    if item.media_type == VaultItem.VIDEO:
                        photo = getattr(item, "photo", None)
                        raw_dur = getattr(photo, "video_length", None) if photo else None
                        duration = parse_video_duration(raw_dur) if raw_dur else 0.0
                        with extracted_video_frames(str(src_path), duration, None) as frames:
                            frame_list = frames or ([str(thumb)] if thumb.is_file() else [])
                            scores = [
                                s
                                for fp in frame_list
                                if (s := visual_detectors.score_aigc_image(fp)) is not None
                            ]
                            if scores:
                                avg = sum(scores) / len(scores)
                                peak = max(scores)
                                score = round(0.6 * peak + 0.4 * avg, 4)
                                source = "visual"
                    else:
                        img_path = str(thumb) if thumb.is_file() else str(src_path)
                        vscore = visual_detectors.score_aigc_image(img_path)
                        if vscore is not None:
                            score = float(vscore)
                            source = "visual"

                existing_status = "pending"
                existing = review_map.get(str(item.pk))
                if isinstance(existing, dict) and existing.get("aigc_status") in (
                    "pending",
                    "confirmed",
                    "ignored",
                ):
                    existing_status = str(existing["aigc_status"])

                updates[str(item.pk)] = {
                    "aigc_score": score,
                    "aigc_source": source,
                    "aigc_status": existing_status,
                    "scanned_at": now_iso,
                }
                scanned += 1
            except Exception:
                logger.warning("vault: AIGC review scan failed for item %s", item.pk, exc_info=True)
                errors += 1
    finally:
        visual_detectors.unload_idle_sessions()

    if updates:
        update_sandbox_meta(user.pk, lambda m: m["review"].update(updates))

    remaining = max(0, len([i for i in candidates if str(i.pk) not in review_map and str(i.pk) not in updates]))
    return {
        "scanned": scanned,
        "errors": errors,
        "remaining": remaining,
        "aigc_model_installed": aigc_installed,
    }


def action_vault_review(
    user: User,
    *,
    item_ids: list[int],
    action: str,
) -> int:
    """Apply confirm/ignore/reset (in ``sandbox_meta.json``) or trash (in vault trash)."""
    owned_ids = list(
        VaultItem.objects.owned_by(user)
        .filter(pk__in=item_ids, trashed_at__isnull=True)
        .values_list("pk", flat=True)
    )
    if not owned_ids:
        return 0
    if action == "trash":
        return (
            VaultItem.objects.owned_by(user)
            .filter(pk__in=owned_ids, trashed_at__isnull=True)
            .update(trashed_at=timezone.now())
        )
    status_map = {
        "confirm": "confirmed",
        "ignore": "ignored",
        "reset": "pending",
    }
    target_status = status_map[action]
    updated = 0

    def _mutate(meta: dict[str, dict[str, dict[str, Any]]]) -> None:
        nonlocal updated
        review = meta["review"]
        for pk in owned_ids:
            key = str(pk)
            entry = review.get(key)
            if isinstance(entry, dict):
                entry["aigc_status"] = target_status
                updated += 1

    update_sandbox_meta(user.pk, _mutate)
    return updated
