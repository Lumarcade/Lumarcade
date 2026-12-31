"""External subtitle (.srt / .vtt / .ass) validation and WebVTT conversion."""

from __future__ import annotations

import os
import re

from api.mime import extension
from api.photos.paths import is_valid_path, resolves_inside

_SRT_TIME_RE = re.compile(r"(\d{2}:\d{2}:\d{2}),(\d{3})")
_ASS_OVERRIDE_RE = re.compile(r"\{[^}]*\}")


def srt_to_vtt(content: str) -> str:
    """Convert SubRip (.srt) text to WebVTT format for browser ``<track>``."""
    cleaned = content.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    converted = _SRT_TIME_RE.sub(r"\1.\2", cleaned)
    return "WEBVTT\n\n" + converted.strip() + "\n"


def _ass_time_to_vtt(raw: str) -> str:
    parts = raw.strip().split(":")
    if len(parts) != 3:
        return "00:00:00.000"
    h = int(parts[0])
    m = int(parts[1])
    sec_parts = parts[2].split(".")
    s = int(sec_parts[0])
    cs = int(sec_parts[1]) if len(sec_parts) > 1 else 0
    return f"{h:02d}:{m:02d}:{s:02d}.{cs * 10:03d}"


def ass_to_vtt(content: str) -> str:
    """Convert ASS/SSA Dialogue events into simple WebVTT cues."""
    cleaned = content.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    cues: list[str] = ["WEBVTT", ""]
    for line in cleaned.splitlines():
        if not line.startswith("Dialogue:"):
            continue
        fields = line.split(",", 9)
        if len(fields) < 10:
            continue
        start = _ass_time_to_vtt(fields[1])
        end = _ass_time_to_vtt(fields[2])
        text = _ASS_OVERRIDE_RE.sub("", fields[9]).replace("\\N", "\n").replace("\\n", "\n").strip()
        if text:
            cues.append(f"{start} --> {end}\n{text}\n")
    return "\n".join(cues).rstrip() + "\n"


def load_subtitle_as_vtt(sub_path: str, root_path: str) -> str | None:
    """Safely read a subtitle file inside ``root_path`` and return WebVTT text."""
    if not sub_path or not root_path:
        return None
    if not is_valid_path(sub_path, root_path) or not resolves_inside(sub_path, root_path):
        return None
    if not os.path.isfile(sub_path):
        return None

    ext = extension(sub_path)
    raw: str | None = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            with open(sub_path, encoding=encoding) as fh:
                raw = fh.read()
            break
        except UnicodeDecodeError:
            continue
    if raw is None:
        return None

    if ext == ".vtt":
        return raw if raw.lstrip("\ufeff").startswith("WEBVTT") else ("WEBVTT\n\n" + raw)
    if ext == ".srt":
        return srt_to_vtt(raw)
    if ext == ".ass":
        return ass_to_vtt(raw)
    return None
