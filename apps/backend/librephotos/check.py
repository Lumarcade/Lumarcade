"""`librephotos.exe check` — a post-install health report (1.6.0.21).

It does not start the server. With the database present it prints the version,
data directory, DB size, photo/user/album counts and free disk space, so right
after an install or upgrade the user can see in one screen that their library
came across intact. Exit 0 when everything checks out, 1 if a check fails (the
report still prints), 2 when it cannot even read the data dir.

No Django import, no ORM: it opens the SQLite file with the standard library so
`check` works before a first start and without warming anything up. A missing
or locked database is reported as "not started yet", not as a failure.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

from librephotos.backup_verify import verify_backup_file
from librephotos.versioning import is_local_build

VERSION_FILE = "LOCAL_VERSION.txt"
BUILD_INFO_FILE = "build_info.json"
DB_RELATIVE = Path("db") / "librephotos.sqlite3"

# What the report counts, by the tables that hold it. The names are the ones
# the ORM creates (api_photo, api_file, api_user, ...: the app label is `api`,
# not `auth`), and an album is one of four tables, so the label sums them. A
# table missing from an older database is skipped, never an error (1.6.0.25:
# three of the five names used to be wrong, so only Photos and People printed).
_COUNTS = (
    ("Photos", ("api_photo",)),
    ("Files", ("api_file",)),
    ("Users", ("api_user",)),
    ("Albums", ("api_albumuser", "api_albumauto", "api_albumthing", "api_albumplace")),
    ("People", ("api_person",)),
)


def _read_version(root: Path) -> str | None:
    local = root / VERSION_FILE
    if local.is_file():
        return local.read_text(encoding="utf-8").strip() or None
    build_info = root / BUILD_INFO_FILE
    if build_info.is_file():
        try:
            return json.loads(build_info.read_text(encoding="utf-8")).get("version")
        except OSError, json.JSONDecodeError:
            return None
    return None


def _count_rows(db_path: Path) -> dict[str, int] | None:
    if not db_path.is_file():
        return None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    except sqlite3.Error:
        return None
    try:
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        out: dict[str, int] = {}
        for label, group in _COUNTS:
            present = [table for table in group if table in tables]
            if not present:
                continue
            try:
                out[label] = sum(
                    conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                    for table in present
                )
            except sqlite3.Error:
                pass
        return out
    finally:
        conn.close()


def _free_gb(path: Path) -> float | None:
    try:
        return shutil.disk_usage(path).free / (1024**3)
    except OSError:
        return None


#: This build's one-click backup folder, beside the data directory. Kept a
#: literal here (the same name as api.runtime.db_backup.LOCAL_BACKUP_DIR_NAME)
#: because `check` must run without Django, which that module imports.
LOCAL_BACKUP_DIR_NAME = "备份"
#: The file that names the second, off-disk backup folder (1.6.0.31).
DESTINATION_FILE = "backup_destination.txt"


def _off_disk_destination(data: Path) -> Path | None:
    """The second backup folder the user named, or None (1.6.0.31)."""
    try:
        text = (data / DESTINATION_FILE).read_text(encoding="utf-8").strip()
    except OSError, UnicodeDecodeError:
        return None
    return Path(text) if text else None


def _newest_in(folder: Path) -> Path | None:
    if not folder.is_dir():
        return None
    copies = [path for path in folder.glob("*.sqlite3") if path.is_file()]
    if not copies:
        return None
    return max(copies, key=lambda path: (path.stat().st_mtime, str(path)))


def _newest_backup(data: Path) -> Path | None:
    """The most recent database copy this install has, wherever it was written.

    Two places hold one: ``备份`` beside the data directory (1.6.0.29's
    one-click backups, and one folder per version of the hand-made ones, so it
    is searched a level down) and ``db/backups`` (the copies the start makes
    before migrations).
    """
    candidates: list[Path] = []
    beside = data.parent / LOCAL_BACKUP_DIR_NAME
    if beside.is_dir():
        candidates += [path for path in beside.rglob("*.sqlite3") if path.is_file()]
    own = data / "db" / "backups"
    if own.is_dir():
        candidates += [path for path in own.glob("*.sqlite3") if path.is_file()]
    if not candidates:
        return None
    return max(candidates, key=lambda path: (path.stat().st_mtime, str(path)))


def _backup_line(backup: Path) -> str:
    stats = backup.stat()
    when = datetime.fromtimestamp(stats.st_mtime)
    size = stats.st_size / (1024**2)
    shown = f"{size / 1024:.1f} GB" if size >= 1024 else f"{max(1, round(size))} MB"
    return f"{when:%Y-%m-%d %H:%M}, {shown}"


def _report_backups(data: Path) -> int:
    """Print the backup lines; 1 when a backup is invalid or a configured off-disk folder has no copy."""
    failed = False
    backup = _newest_backup(data)
    if backup is not None:
        check_result = verify_backup_file(backup)
        tag = "[OK]" if check_result.ok else f"[INVALID - {check_result.reason}]"
        print(f"Last backup : {_backup_line(backup)}  {tag}")
        print(f"Backup file : {backup}")
        if not check_result.ok:
            failed = True

    destination = _off_disk_destination(data)
    if destination is None:
        return 1 if failed else 0
    off_disk = _newest_in(destination)
    if off_disk is None:
        # A folder the user set and that now has no copy: worth a look.
        print(f"Off-disk    : MISSING - no backup in {destination}")
        return 1
    off_result = verify_backup_file(off_disk)
    off_tag = "[OK]" if off_result.ok else f"[INVALID - {off_result.reason}]"
    print(f"Off-disk    : {_backup_line(off_disk)}  {off_tag}")
    print(f"Off-disk at : {off_disk}")
    if not off_result.ok:
        failed = True
    return 1 if failed else 0


def run(data_dir: str, root: str | None = None) -> int:
    """Print the report and return the process exit code."""
    data = Path(data_dir)
    print("Lumarcade install check")
    print("=" * 40)

    version = _read_version(Path(root) if root else Path(sys.executable).parent)
    print(f"Version     : {version or '(unknown)'}")
    if is_local_build(version):
        # 1.6.0.22: a local fork build does not follow the official updater.
        print("Update path : manual (local build; official auto-update is off)")
    print(f"Data dir    : {data}")

    if not data.is_dir():
        print("Data dir    : MISSING - Lumarcade has not been started yet.")
        print("Start it once; re-run `librephotos.exe check` afterwards.")
        return 2

    db_path = data / DB_RELATIVE
    counts = _count_rows(db_path)
    if counts is None:
        print("Database    : not found (has Lumarcade been started once?)")
        status = 0
    else:
        for label, value in counts.items():
            print(f"{label:14}: {value}")
        status = 0

    free = _free_gb(data)
    if free is not None:
        marker = "OK" if free >= 2 else "LOW"
        print(f"Free space  : {free:.1f} GB on data drive  [{marker}]")
        if free < 2:
            status = 1

    if _report_backups(data):
        status = 1

    print("=" * 40)
    if status == 0:
        print("Checks passed.")
    else:
        print("Some checks need attention - see above.")
    return status
