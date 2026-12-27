"""Worker heartbeat for the library administrator. Never store folder names."""

import hashlib
import json
import tempfile
import time
from pathlib import Path

from constance import config
from django.conf import settings

from api.photos.paths import library_roots

FILE = "watch-status.json"
STALE_SECONDS = 90
MODES = ("live", "periodic", "away", "pending", "off", "error", "missing")


def identity(owner, path):
    return hashlib.sha256(f"{owner}:{path}".encode()).hexdigest()


def publish(mode, roots=None):
    temp = None
    try:
        folder = Path(settings.BASE_DATA)
        with tempfile.NamedTemporaryFile(dir=folder, mode="w", delete=False) as out:
            temp = Path(out.name)
            json.dump({"at": time.time(), "mode": mode, "roots": roots or {}}, out)
        temp.replace(folder / FILE)
    except OSError:
        # A read-only data directory must not interrupt the event loop.
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                pass


def report(user):
    enabled = bool(config.LIBRARY_WATCH)
    mode, roots = "pending", {}
    try:
        record = json.loads((Path(settings.BASE_DATA) / FILE).read_text("utf8"))
        if (
            0 <= time.time() - record["at"] <= STALE_SECONDS
            and record["mode"] in MODES
            and isinstance(record["roots"], dict)
        ):
            mode, roots = record["mode"], record["roots"]
    except ValueError, KeyError, TypeError, OSError:
        pass
    if not enabled:
        mode = "off"
    elif mode == "off":
        mode = "pending"
    folders = []
    for path in library_roots(user):
        # Folder numbers refer to this account's library order. No filesystem
        # access here, even when a remote drive is unplugged.
        value = (
            roots.get(identity(user.pk, path), "pending") if mode == "live" else mode
        )
        folders.append(value if value in MODES else "pending")
    return {"enabled": enabled, "mode": mode, "folders": folders}
