"""``manage`` and daily: keep a copy of the SQLite database (1.6.0.60).

The tray already backs up with one click (1.6.0.29); this is the same service
behind the web UI, plus the daily run that makes it automatic. A backup is a
copy of one file plus its ``.json`` saying what produced it, so a restore is
copying it back.
"""

from __future__ import annotations

import datetime
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import DEFAULT_DB_ALIAS, connections

from librephotos import recovery
from api.jobs.queue import remove_schedule, replace_schedule
from api.models.task_queue import TaskSchedule
from api.runtime.db_backup import backup_database, local_backup_dir, sqlite_file

DAILY_BACKUP_TASK = "api.jobs.db_backup_job.run_daily_backup"
DAILY_BACKUP_FUNC = "run_daily_backup"
DAILY_BACKUP_NAME = "Daily database backup"


@dataclass(frozen=True)
class BackupFile:
    """One backup on disk: its file, its size and when it was made."""

    name: str
    size_bytes: int
    created_at: datetime.datetime


def backup_directory() -> Path | None:
    """The folder this install keeps its backups in, or None without a SQLite file."""
    source = sqlite_file(connections[DEFAULT_DB_ALIAS])
    return None if source is None or not source.exists() else local_backup_dir(source)


def backup_files() -> list[BackupFile]:
    """The backups in the folder, newest first."""
    directory = backup_directory()
    if directory is None or not directory.is_dir():
        return []
    files = [
        BackupFile(
            name=path.name,
            size_bytes=path.stat().st_size,
            created_at=datetime.datetime.fromtimestamp(
                path.stat().st_mtime, tz=datetime.UTC
            ),
        )
        for path in directory.glob("librephotos-*.sqlite3")
        if path.is_file()
    ]
    return sorted(files, key=lambda entry: entry.created_at, reverse=True)


def run_backup() -> str:
    """Back up now, keeping ``DB_BACKUP_KEEP`` copies; returns what happened."""
    return backup_database(
        connections[DEFAULT_DB_ALIAS],
        only_if_pending=False,
        keep=max(1, int(getattr(settings, "DB_BACKUP_KEEP", 3))),
        directory=backup_directory(),
    )


def ensure_daily_schedule() -> bool:
    """Make sure the daily backup is scheduled; whether it was added (1.6.0.60).

    Called when the page that shows the backups is read: a fresh install gets
    its daily backup the first time the person looks, and a restart leaves the
    existing schedule (and its next run) alone.
    """
    if not policy()["enabled"]:
        remove_schedule(DAILY_BACKUP_TASK)
        return False
    return replace_schedule(
        DAILY_BACKUP_TASK,
        name=DAILY_BACKUP_NAME,
        schedule_type=TaskSchedule.DAILY,
    )


def run_daily_backup(**_kwargs: Any) -> str:
    """The scheduled task: the same backup, run by the queue."""
    config = policy()
    if not config["enabled"]:
        return "disabled"
    if full_support():
        return run_full_backup()
    return run_backup()


def policy():
    return recovery.read(
        Path(settings.BASE_DATA),
        recovery.POLICY,
        {
            "enabled": True,
            "keep": max(1, int(getattr(settings, "DB_BACKUP_KEEP", 3))),
            "target": "",
        },
    )


def full_support():
    return (
        sqlite_file(connections[DEFAULT_DB_ALIAS])
        == Path(settings.BASE_DATA) / recovery.DATABASE
    )


def run_full_backup(**_kwargs):
    if not full_support():
        return "unsupported"
    try:
        recovery.backup(Path(settings.BASE_DATA), policy())
    except BlockingIOError:
        return "busy"
    except Exception:
        return "failed"
    return recovery.status(Path(settings.BASE_DATA)).get("backup", "failed")
