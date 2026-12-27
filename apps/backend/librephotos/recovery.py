"""Encrypted Windows restore points. No Django setup needed during offline recovery."""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from librephotos.backup_verify import verify_backup_file
from librephotos.instance_lock import try_lock

DATABASE = Path("db/librephotos.sqlite3")
DIRECTORIES = ("vault", "protected_media", "tls", "config")
CONFIGS = (
    "ai_restore_config.json",
    "idle_schedule_state.json",
    "backup_destination.txt",
    "backup_policy.json",
    "secret.key",
    ".env",
    "config.json",
)
ASSETS = (
    *DIRECTORIES,
    *CONFIGS,
    *(str(DATABASE) + s for s in ("-wal", "-shm", "-journal")),
    str(DATABASE),
)
POINT = re.compile(r"(daily|rescue)-\d{8}T\d{12}Z-[0-9a-f]{16}\.lpa")
BLOCK = 4 * 1024 * 1024
KEY = "recovery.key"
POLICY = "backup_policy.json"
STATE = "recovery-status.json"
PENDING = "restore.pending"
JOURNAL = "restore-switch.json"


def read(root, name, default):
    try:
        return json.loads((root / name).read_text("utf8"))
    except FileNotFoundError:
        return default


def write(root, name, value):
    with tempfile.NamedTemporaryFile(
        dir=root, delete=False, mode="w", encoding="utf8"
    ) as out:
        json.dump(value, out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, root / name)


def status(root, **updates):
    state = read(root, STATE, {})
    if updates:
        state.update(updates)
        write(root, STATE, state)
    return state


@contextmanager
def exclusive(root):
    with (root / "recovery.lock").open("a+b") as handle:
        if not try_lock(handle):
            raise BlockingIOError
        yield


def plain(path):
    if path.is_symlink() or path.is_junction():
        raise ValueError("Linked recovery path")
    return path


def local(root):
    return plain(plain(plain(root / "db") / "backups") / "points")


def remote(root, target):
    if not target or not Path(target).is_absolute():
        raise ValueError
    base = Path(target).resolve(strict=True)
    if not base.is_dir() or base.is_relative_to(root.resolve()):
        raise ValueError
    photos = os.environ.get("PHOTOS")
    if photos and base.is_relative_to(Path(photos).absolute()):
        raise ValueError
    identity = hashlib.sha256(plain(root / KEY).read_bytes()).hexdigest()[:24]
    return plain(base / ("Lumarcade-points-" + identity))


def points(folder):
    return (
        sorted(
            (
                p.name
                for p in folder.iterdir()
                if POINT.fullmatch(p.name) and not p.is_symlink() and p.is_file()
            ),
            reverse=True,
        )
        if folder.is_dir()
        else []
    )


def prune(folder, keep):
    for name in [n for n in points(folder) if n.startswith("daily-")][max(1, keep) :]:
        (folder / name).unlink()


def migrations(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        return {
            row[0]
            for row in db.execute("SELECT name FROM django_migrations WHERE app='api'")
        }


def check(db, known):
    result = verify_backup_file(db, full_integrity=True, known_api_migrations=known)
    if not result.ok or not known or migrations(db) != known:
        raise ValueError("Invalid or incompatible database")


def inventory(root):
    """Refuse links and concurrent changes rather than taking a partial vault."""
    files = {}

    def visit(path):
        info = plain(path).stat()
        if path.is_dir():
            for child in path.iterdir():
                visit(child)
        elif path.is_file():
            files[path.relative_to(root).as_posix()] = (info.st_size, info.st_mtime_ns)
        else:
            raise ValueError

    for name in (*DIRECTORIES, *CONFIGS):
        path = plain(root / name)
        try:
            path.stat()
        except FileNotFoundError:
            continue
        visit(path)
    if (
        "protected_media/secret.key" not in files
        or not files["protected_media/secret.key"][0]
    ):
        raise ValueError("Missing installation key")
    return files


def cipher(root, create=False):
    key = plain(root / KEY)
    if create and not key.exists():
        with key.open("xb") as out:
            out.write(AESGCM.generate_key(bit_length=256))
            out.flush()
            os.fsync(out.fileno())
    return AESGCM(key.read_bytes())


def seal(root, db, out, name, files):
    """Each record authenticates its position, point name and a fresh stream id."""
    aes = cipher(root, create=True)
    prefix = name.encode() + secrets.token_bytes(16)
    out.write(prefix[-16:])
    index = 0

    def record(data):
        nonlocal index
        nonce = secrets.token_bytes(12)
        payload = aes.encrypt(nonce, data, prefix + index.to_bytes(8))
        out.write(len(payload).to_bytes(4) + nonce + payload)
        index += 1

    record(json.dumps([1, os.getenv("IMAGE_TAG", "dev")]).encode())
    for relative in (DATABASE.as_posix(), *files):
        source = db if relative == DATABASE.as_posix() else root / relative
        record(json.dumps([relative, source.stat().st_size]).encode())
        with plain(source).open("rb") as handle:
            while chunk := handle.read(BLOCK):
                record(chunk)
    record(b"")
    out.flush()
    os.fsync(out.fileno())


def unpack(root, path, name, stage):
    """Only emit authenticated records into a fresh, local staging area."""
    if not POINT.fullmatch(name):
        raise ValueError
    aes = cipher(root)
    with plain(path).open("rb") as stream:
        prefix = name.encode() + stream.read(16)
        index = 0

        def record():
            nonlocal index
            size = int.from_bytes(stream.read(4))
            if not 16 <= size <= BLOCK + 16:
                raise ValueError
            nonce, data = stream.read(12), stream.read(size)
            if len(data) != size:
                raise ValueError("Truncated recovery record")
            chunk = aes.decrypt(nonce, data, prefix + index.to_bytes(8))
            index += 1
            return chunk

        if json.loads(record()) != [1, os.getenv("IMAGE_TAG", "dev")]:
            raise ValueError("Version mismatch")
        while header := record():
            relative, remaining = json.loads(header)
            item = Path(relative)
            if (
                item.anchor
                or ".." in item.parts
                or "\\" in relative
                or ":" in relative
                or (
                    item != DATABASE
                    and relative not in CONFIGS
                    and item.parts[0] not in DIRECTORIES
                )
            ):
                raise ValueError
            dest = stage / item
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as out:
                while remaining:
                    chunk = record()
                    if not chunk or len(chunk) > remaining:
                        raise ValueError
                    out.write(chunk)
                    remaining -= len(chunk)
        if stream.read(1) or not (stage / "protected_media/secret.key").stat().st_size:
            raise ValueError
    check(stage / DATABASE, migrations(plain(plain(root / "db") / DATABASE.name)))


def validate(root, path, name):
    with tempfile.TemporaryDirectory(dir=root) as temp:
        unpack(root, path, name, Path(temp))


def snapshot(root, rescue=False):
    from api.runtime.db_backup import copy_database

    folder = local(root)
    folder.mkdir(parents=True, exist_ok=True)
    kind = "rescue" if rescue else "daily"
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    name = f"{kind}-{stamp}-{secrets.token_hex(8)}.lpa"
    with tempfile.TemporaryDirectory(dir=root) as temp:
        db = Path(temp) / DATABASE.name
        files = inventory(root)
        copy_database(root / DATABASE, db)
        check(db, migrations(root / DATABASE))
        candidate = Path(temp) / name
        with candidate.open("xb") as out:
            seal(root, db, out, name, files)
        if inventory(root) != files:
            raise ValueError("Assets changed during backup")
        validate(root, candidate, name)
        candidate.replace(folder / name)
    return folder / name


def sync(root, point, target, keep):
    try:
        folder = remote(root, target)
        folder.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            candidate = Path(temp) / point.name
            shutil.copyfile(point, candidate)
            validate(root, candidate, point.name)
            candidate.replace(folder / point.name)
        prune(folder, keep)
        return "verified"
    except OSError:
        return "offline"
    except Exception:
        return "failed"


def backup(root, policy):
    with exclusive(root):
        if (root / PENDING).exists():
            return
        status(root, backup="running", sync="idle")
        try:
            point = snapshot(root)
            prune(point.parent, policy["keep"])
            target = policy["target"]
            status(
                root,
                backup="verified",
                last=datetime.now(UTC).isoformat(),
                sync="running" if target else "idle",
            )
            if target:
                status(root, sync=sync(root, point, target, policy["keep"]))
        except Exception:
            status(root, backup="failed")


def prepare(root, folder, name):
    if not POINT.fullmatch(name) or (root / PENDING).exists():
        raise ValueError
    with tempfile.TemporaryDirectory(dir=root) as temp:
        candidate = Path(temp) / name
        shutil.copyfile(plain(folder / name), candidate)
        validate(root, candidate, name)
        candidate.replace(root / "restore.lpa")
        status(root, restore="restarting")
        write(root, PENDING, name)


def rollback(root):
    """Idempotent, including another power loss during rollback."""
    journal = read(root, JOURNAL, None)
    if journal is None:
        return
    old = root / "restore-old"
    for name in reversed(ASSETS):
        live, saved = root / name, old / name
        if saved.exists() or name not in journal:
            if live.exists():
                live.replace(old / ("discard-" + live.name))
            if saved.exists():
                saved.replace(live)
    (root / JOURNAL).unlink()
    shutil.rmtree(old, ignore_errors=True)
    status(root, restore="failed")


def install(root, stage):
    old = root / "restore-old"
    if old.exists():
        raise ValueError("Previous restore directory still present")
    old.mkdir()
    (old / "db").mkdir()
    write(root, JOURNAL, [n for n in ASSETS if (root / n).exists()])
    for name in ASSETS:
        live, new = plain(root / name), stage / name
        if live.exists():
            live.replace(old / name)
        if new.exists():
            new.replace(live)
    (root / JOURNAL).unlink()
    shutil.rmtree(old, ignore_errors=True)


def recover_at_start(root):
    """Called with the instance lock held, before Django, migrations or workers."""
    if not (root / JOURNAL).exists() and not (root / PENDING).exists():
        if (root / STATE).exists():
            previous = status(root)
            for key in ("restore", "backup", "sync"):
                if previous.get(key) in ("running", "checking", "restarting"):
                    status(root, **{key: "failed"})
        return
    with exclusive(root):
        rollback(root)
        name = read(root, PENDING, None)
        if not name:
            return
        (root / PENDING).unlink()
        try:
            with tempfile.TemporaryDirectory(dir=root) as temp:
                stage = Path(temp)
                unpack(root, root / "restore.lpa", name, stage)
                snapshot(root, rescue=True)
                install(root, stage)
        except Exception:
            rollback(root)
            status(root, restore="failed")
        else:
            status(root, restore="restored", backup="idle", sync="idle")
        finally:
            (root / "restore.lpa").unlink(missing_ok=True)
