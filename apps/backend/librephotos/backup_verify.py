"""Pure-stdlib SQLite backup verification (no Django imports)."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

SQLITE_HEADER = b"SQLite format 3\x00"
MIN_SQLITE_BYTES = 512


@dataclass(frozen=True)
class BackupCheckResult:
    ok: bool
    reason: str
    size_bytes: int
    api_migration_count: int
    version: str | None = None


def _read_sidecar_version(path: Path) -> str | None:
    try:
        payload = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if isinstance(payload, dict) and isinstance(payload.get("version"), str):
        return payload["version"]
    return None


def verify_backup_file(
    path: Path,
    *,
    known_api_migrations: set[str] | None = None,
    full_integrity: bool = False,
) -> BackupCheckResult:
    """Verify readability, non-empty SQLite header, integrity, and migration compatibility."""
    try:
        if not path.is_file():
            return BackupCheckResult(False, "unreadable", 0, 0)
        size_bytes = path.stat().st_size
    except OSError:
        return BackupCheckResult(False, "unreadable", 0, 0)

    if size_bytes < MIN_SQLITE_BYTES:
        return BackupCheckResult(False, "empty_or_too_small", size_bytes, 0)

    try:
        with path.open("rb") as handle:
            header = handle.read(len(SQLITE_HEADER))
    except OSError:
        return BackupCheckResult(False, "unreadable", size_bytes, 0)

    if header != SQLITE_HEADER:
        return BackupCheckResult(False, "invalid_sqlite_header", size_bytes, 0)

    if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
        return BackupCheckResult(False, "incomplete_wal_or_journal", size_bytes, 0)

    version = _read_sidecar_version(path)
    pragma = "PRAGMA integrity_check" if full_integrity else "PRAGMA quick_check"
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            if db.execute(pragma).fetchall() != [("ok",)]:
                return BackupCheckResult(False, "integrity_check_failed", size_bytes, 0, version)

            cols = {row[1] for row in db.execute("PRAGMA table_info(django_migrations)").fetchall()}
            if not cols:
                return BackupCheckResult(False, "missing_api_migrations", size_bytes, 0, version)

            if "name" in cols:
                rows = db.execute("SELECT name FROM django_migrations WHERE app='api'").fetchall()
                backup_names = {str(row[0]) for row in rows if row and row[0]}
                if not backup_names:
                    return BackupCheckResult(False, "missing_api_migrations", size_bytes, 0, version)
                if known_api_migrations is not None and (backup_names - known_api_migrations):
                    return BackupCheckResult(
                        False,
                        "incompatible_newer_version",
                        size_bytes,
                        len(backup_names),
                        version,
                    )
                migration_count = len(backup_names)
            else:
                has_api = db.execute("SELECT 1 FROM django_migrations WHERE app='api' LIMIT 1").fetchone()
                if has_api is None:
                    return BackupCheckResult(False, "missing_api_migrations", size_bytes, 0, version)
                migration_count = 1
    except (OSError, sqlite3.Error, ValueError):
        return BackupCheckResult(False, "integrity_check_failed", size_bytes, 0, version)

    return BackupCheckResult(True, "ok", size_bytes, migration_count, version)
