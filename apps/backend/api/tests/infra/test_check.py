from __future__ import annotations

import json
import sqlite3
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase

from librephotos import check


def _make_db(path: Path) -> None:
    """A database with the tables the ORM really creates (app label `api`).

    The old fixture invented `auth_user` and `api_album`, which this code then
    queried: the test passed while the real report counted three of five rows
    as missing (1.6.0.25).
    """
    conn = sqlite3.connect(str(path))
    for table in ("api_photo", "api_file", "api_user", "api_person"):
        conn.execute(f"CREATE TABLE {table} (id INTEGER PRIMARY KEY)")
    for table in ("api_albumuser", "api_albumauto", "api_albumthing", "api_albumplace"):
        conn.execute(f"CREATE TABLE {table} (id INTEGER PRIMARY KEY)")
    conn.executemany("INSERT INTO api_photo VALUES (?)", [(1,), (2,), (3,)])
    conn.executemany("INSERT INTO api_file VALUES (?)", [(1,), (2,), (3,), (4,)])
    conn.execute("INSERT INTO api_user VALUES (1)")
    conn.execute("INSERT INTO api_person VALUES (1)")
    # Two albums, in the two tables that hold this library's albums.
    conn.execute("INSERT INTO api_albumauto VALUES (1)")
    conn.execute("INSERT INTO api_albumthing VALUES (1)")
    conn.commit()
    conn.close()


def _make_valid_backup(path: Path) -> None:
    conn = sqlite3.connect(str(path))
    conn.execute("CREATE TABLE django_migrations (id INTEGER PRIMARY KEY, app TEXT, name TEXT)")
    conn.execute("INSERT INTO django_migrations (app, name) VALUES ('api', '0001_initial')")
    conn.commit()
    conn.close()


class CheckTest(SimpleTestCase):
    def test_reports_missing_data_dir(self):
        self.assertEqual(check.run("/nonexistent-dir-xyz"), 2)

    def test_counts_existing_tables(self):

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "db").mkdir()
            _make_db(data / "db" / "librephotos.sqlite3")
            self.assertEqual(check.run(str(data)), 0)

    def test_the_report_says_every_count_it_documents(self):
        """Each row the report documents is printed from the table that really
        holds it: Photos, Files, Users, Albums (four tables summed) and People
        (1.6.0.25 — `auth_user`, `api_album` and `api_photo_metadata` do not
        exist in a real database, so these three rows never printed)."""
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "db").mkdir()
            _make_db(data / "db" / "librephotos.sqlite3")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                check.run(str(data))
        report = out.getvalue()
        for label, count in (
            ("Photos", 3),
            ("Files", 4),
            ("Users", 1),
            ("Albums", 2),
            ("People", 1),
        ):
            self.assertIn(f"{label:14}: {count}", report)

    def test_missing_database_is_not_started_yet(self):

        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(check.run(tmp), 0)

    def test_reads_version_from_local_version_txt(self):

        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "LOCAL_VERSION.txt").write_text("1.6.0.21", encoding="utf-8")
            self.assertEqual(check._read_version(Path(tmp)), "1.6.0.21")

    def test_reads_version_from_build_info_json(self):

        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "build_info.json").write_text(
                json.dumps({"version": "1.6.0.21"}), encoding="utf-8"
            )
            self.assertEqual(check._read_version(Path(tmp)), "1.6.0.21")

    def test_it_names_the_newest_backup(self):
        """1.6.0.29: one line says when the database was last copied, and where.

        The tray writes into ``备份`` beside the data directory; older hand-made
        copies live one folder down there (one per version), so both are found.
        """
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            beside = Path(tmp) / "备份" / "db-1.6.0.8-20261126"
            beside.mkdir(parents=True)
            backup = beside / "librephotos.sqlite3"
            _make_valid_backup(backup)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                status = check.run(str(data))

        report = out.getvalue()
        self.assertEqual(status, 0)
        self.assertIn("Last backup :", report)
        self.assertIn("[OK]", report)
        self.assertIn(str(backup), report)

    def test_no_backup_line_before_the_first_copy(self):
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                check.run(str(data))

        self.assertNotIn("Last backup", out.getvalue())

    def test_it_names_the_off_disk_copy_when_one_is_set(self):
        """1.6.0.31: the second backup folder, and what is in it."""
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            off_disk = Path(tmp) / "usb" / "备份"
            off_disk.mkdir(parents=True)
            copy = off_disk / "librephotos-1.6.0.31-20261127T010000Z.sqlite3"
            _make_valid_backup(copy)
            (data / check.DESTINATION_FILE).write_text(str(off_disk), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                status = check.run(str(data))

        report = out.getvalue()
        self.assertIn("Off-disk    :", report)
        self.assertIn(str(copy), report)
        self.assertEqual(status, 0)

    def test_a_configured_off_disk_folder_with_nothing_in_it_is_flagged(self):
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            empty = Path(tmp) / "usb"
            empty.mkdir()
            (data / check.DESTINATION_FILE).write_text(str(empty), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                status = check.run(str(data))

        report = out.getvalue()
        self.assertIn("Off-disk    : MISSING", report)
        self.assertEqual(status, 1)

    def test_corrupt_or_empty_backup_is_flagged_invalid(self):
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            beside = Path(tmp) / "备份" / "db-bad"
            beside.mkdir(parents=True)
            backup = beside / "librephotos.sqlite3"
            backup.write_bytes(b"not-a-sqlite-file" * 64)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                status = check.run(str(data))

        report = out.getvalue()
        self.assertEqual(status, 1)
        self.assertIn("INVALID - invalid_sqlite_header", report)

    def test_low_free_space_marks_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "db").mkdir()
            _make_db(data / "db" / "librephotos.sqlite3")
            with patch.object(check, "_free_gb", return_value=0.5):
                self.assertEqual(check.run(str(data)), 1)

    def test_a_local_build_says_updates_are_manual(self):
        import contextlib
        import io
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            root = Path(tmp) / "root"
            root.mkdir()
            (root / "LOCAL_VERSION.txt").write_text("1.6.0.30", encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                check.run(str(data), str(root))
        self.assertIn("Update path : manual (local build", out.getvalue())

    def test_an_official_version_says_nothing_about_manual_updates(self):
        import contextlib
        import io
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            (data / "db").mkdir(parents=True)
            _make_db(data / "db" / "librephotos.sqlite3")
            root = Path(tmp) / "root"
            root.mkdir()
            (root / "LOCAL_VERSION.txt").write_text("1.6.0", encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                check.run(str(data), str(root))
        self.assertNotIn("Update path", out.getvalue())
