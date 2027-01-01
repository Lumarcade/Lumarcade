"""Background job runner for ComfyUI AI temporal restoration."""

from __future__ import annotations

import logging
import random
import shutil
import tempfile
from pathlib import Path
from typing import Any

from api.ai_restore import comfyui_client, comfyui_launcher, config, processor
from api.directory_watcher.file_handlers import create_new_image, process_uploaded_photo
from api.models import Photo
from api.models.long_running_job import JobCancelledError, LongRunningJob
from api.models.user import User

logger = logging.getLogger(__name__)


def run_ai_restore_job(
    user_id: int,
    image_hash: str,
    params: dict[str, Any],
    job_id: str,
) -> None:
    """Execute one non-destructive AI temporal restoration job via ComfyUI."""
    user = User.objects.get(pk=user_id)
    job = LongRunningJob.claim(user, LongRunningJob.JOB_AI_RESTORE, job_id)
    if job is None:
        return

    tmp_dir = Path(tempfile.mkdtemp(prefix="lumarcade_ai_restore_"))
    try:
        comfyui_launcher.touch_comfyui_activity()
        cfg = config.load_config()
        if not cfg.get("enabled"):
            raise RuntimeError("AI Restore is disabled in admin settings.")
        comfy_url = config.validate_comfyui_url(str(cfg["comfyui_url"]))
        ready = comfyui_launcher.ensure_comfyui_running()
        if not ready["ready"]:
            raise RuntimeError(ready.get("error", "ComfyUI unavailable"))
        template = config.get_effective_workflow(cfg)
        comfyui_client.check_workflow(comfy_url, template)
        timeout_seconds = int(cfg.get("timeout_seconds") or 600)

        photo = Photo.objects.select_related("main_file").get(
            image_hash=image_hash, owner=user
        )
        if not photo.main_file or not photo.main_file.path:
            raise RuntimeError("Source media file is missing.")
        src_path = Path(photo.main_file.path)
        if not src_path.exists():
            raise RuntimeError(f"Source file not found on disk: {src_path}")

        job.update_progress(current=1, target=5, step="Preparing media and mask")
        job.stop_if_cancelled()

        resolution = int(params.get("resolution") or cfg["default_resolution"])
        fps = int(params.get("fps") or cfg["default_fps"])
        frames = int(params.get("frames") or cfg["default_frames"]) if photo.video else 1
        start_time = max(0.0, float(params.get("start_time") or 0.0))
        region = processor.clamp_region(params.get("region"))
        prompt = str(params.get("prompt") or cfg["default_prompt"]).strip()
        negative_prompt = str(
            params.get("negative_prompt") or cfg["default_negative_prompt"]
        ).strip()
        seed = int(params.get("seed") or random.randint(1, 2**31 - 1))

        width, height, duration = processor.probe_media_dimensions(src_path, photo.video)
        if photo.video:
            clip_duration = max(0.2, frames / max(1, fps))
            if duration > 0 and start_time >= duration:
                start_time = max(0.0, duration - clip_duration)
            media_to_upload = tmp_dir / "input_clip.mp4"
            processor.extract_video_clip(
                src_path, start_time, clip_duration, fps, media_to_upload
            )
        else:
            media_to_upload = tmp_dir / f"input{src_path.suffix or '.png'}"
            shutil.copy2(src_path, media_to_upload)

        mask_path, box_px = processor.generate_mask_png(
            width, height, region, tmp_dir / "mask.png"
        )

        job.update_progress(current=2, target=5, step="Uploading to ComfyUI")
        job.stop_if_cancelled()

        uploaded_media = comfyui_client.upload_file(
            comfy_url, media_to_upload, f"{job_id}_{media_to_upload.name}"
        )
        uploaded_mask = comfyui_client.upload_file(
            comfy_url, mask_path, f"{job_id}_mask.png"
        )

        job.update_progress(current=3, target=5, step="Submitting workflow")
        job.stop_if_cancelled()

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

        job.update_progress(current=4, target=5, step="Running AI restoration")
        output_info = comfyui_client.poll_until_done(
            comfy_url,
            prompt_id,
            timeout_seconds,
            job_id=job_id,
            should_cancel=lambda: bool(job.cancelled),
            on_poll=job.stop_if_cancelled,
        )

        job.update_progress(current=5, target=5, step="Saving restored file")
        job.stop_if_cancelled()

        out_name = str(output_info.get("filename") or "")
        out_suffix = Path(out_name).suffix or (".mp4" if photo.video else ".png")
        out_path = processor.choose_output_path(user, src_path, out_suffix)
        comfyui_client.download_output(comfy_url, output_info, out_path)

        new_photo = create_new_image(user, str(out_path))
        if new_photo is not None:
            process_uploaded_photo(new_photo, str(out_path), job_id)

        job.complete(
            result={
                "source_image_hash": photo.image_hash,
                "restored_image_hash": new_photo.image_hash if new_photo else None,
                "output_path": str(out_path),
                "resolution": resolution,
                "frames": frames,
            }
        )
    except JobCancelledError:
        logger.info("AI restore job %s was cancelled", job_id)
        return
    except Exception as exc:
        logger.exception("AI restore job %s failed", job_id)
        job.fail(error=exc)
    finally:
        comfyui_launcher.touch_comfyui_activity()
        shutil.rmtree(tmp_dir, ignore_errors=True)
