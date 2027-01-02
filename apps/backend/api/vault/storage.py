"""Disk work for the vault: one generated directory per user, and no path in.

Every path is composed here from the owner's id and a server-generated UUID, so
a client-supplied name never reaches the filesystem. The vault directory sits
under ``BASE_DATA`` rather than the library, the protected media root or a
static root: no ordinary media route can resolve a file below it.
"""

from __future__ import annotations

import hashlib
import os
import shutil
from collections.abc import Iterable
from pathlib import Path
from typing import BinaryIO

from django.conf import settings

from api.mime import JPEG_EXTENSION
from api.models.photo import Photo
from api.vault.models import VaultItem


def vault_root() -> Path:
    return Path(settings.BASE_DATA) / "vault"


def owner_root(owner_id: int) -> Path:
    return vault_root() / str(owner_id)


def item_path(owner_id: int, stored_name: object) -> Path:
    root = owner_root(owner_id).resolve()
    path = (root / str(stored_name)).resolve()
    # A junction or symlink below the vault root must not move the target out.
    if root not in path.parents:
        raise ValueError("vault path escapes its owner's directory")
    return path


def thumb_path(owner_id: int, stored_name: object) -> Path:
    """The item's thumbnail, beside its file in a ``thumbs`` directory."""
    root = owner_root(owner_id).resolve()
    path = (root / "thumbs" / f"{stored_name}{JPEG_EXTENSION}").resolve()
    if root not in path.parents:
        raise ValueError("vault path escapes its owner's directory")
    return path


def existing_thumb_names(owner_id: int) -> set[str]:
    """Return the filenames present in the owner's thumbs directory in one scandir call."""
    thumbs_dir = owner_root(owner_id) / "thumbs"
    try:
        with os.scandir(thumbs_dir) as entries:
            return {entry.name for entry in entries if entry.is_file()}
    except FileNotFoundError:
        return set()


def _write_chunks(path: Path, chunks: Iterable[bytes]) -> tuple[int, str]:
    written = 0
    digest = hashlib.md5()
    with open(path, "wb") as handle:
        for chunk in chunks:
            handle.write(chunk)
            digest.update(chunk)
            written += len(chunk)
    return written, digest.hexdigest()


def write_item_with_md5(
    owner_id: int, stored_name: object, chunks: Iterable[bytes]
) -> tuple[int, str]:
    """Write an upload chunk by chunk while computing its MD5 hex digest."""
    root = owner_root(owner_id)
    root.mkdir(parents=True, exist_ok=True)
    return _write_chunks(item_path(owner_id, stored_name), chunks)


def write_item(owner_id: int, stored_name: object, chunks: Iterable[bytes]) -> int:
    """Write an upload chunk by chunk: a 4 GB video never sits in memory."""
    written, _ = write_item_with_md5(owner_id, stored_name, chunks)
    return written


def write_to_folder_with_md5(
    folder: Path, filename: str, chunks: Iterable[bytes]
) -> tuple[Path, int, str]:
    """Write an uploaded file into a chosen library folder while computing its MD5 hex digest."""
    folder.mkdir(parents=True, exist_ok=True)
    base = Path(filename).stem or "item"
    suffix = Path(filename).suffix
    candidate = folder / f"{base}{suffix}"
    counter = 1
    while candidate.exists():
        candidate = folder / f"{base}_{counter}{suffix}"
        counter += 1
    try:
        written, md5_hex = _write_chunks(candidate, chunks)
    except Exception:
        candidate.unlink(missing_ok=True)
        raise
    return candidate, written, md5_hex


def write_to_folder(
    folder: Path, filename: str, chunks: Iterable[bytes]
) -> tuple[Path, int]:
    """Write an uploaded file into a chosen library folder with a collision-safe name."""
    candidate, written, _ = write_to_folder_with_md5(folder, filename, chunks)
    return candidate, written


def delete_item(item: VaultItem) -> None:
    if item.source_path:
        # It shows a library photo's file and holds none of its own: the file stays, and the photo
        # goes back into the library (2026-12-04).
        restore_referenced_photo(item)
    else:
        path = item_path(item.owner_id, item.stored_name)
        if path.exists():
            path.unlink()
    delete_thumb(item)


def restore_referenced_photo(item: VaultItem) -> None:
    """Put the photo a referencing item hid back into the library."""
    if item.photo_id is None:
        return
    Photo.objects.filter(pk=item.photo_id).update(
        out_of_library=False,
        out_of_library_at=None,
        hidden=False,
    )


def delete_thumb(item: VaultItem) -> None:
    path = thumb_path(item.owner_id, item.stored_name)
    if path.exists():
        path.unlink()


def delete_owner_vault(owner_id: int) -> None:
    """Remove a user's whole vault directory, for account deletion."""
    root = owner_root(owner_id)
    if vault_root().resolve() in root.resolve().parents:
        shutil.rmtree(root, ignore_errors=True)


def item_open(item: VaultItem) -> BinaryIO:
    return open(item_file_path(item), "rb")


def item_file_path(item: VaultItem) -> Path:
    """The file an item shows: its own copy, or the library photo it references."""
    if item.source_path:
        return Path(item.source_path)
    return item_path(item.owner_id, item.stored_name)
