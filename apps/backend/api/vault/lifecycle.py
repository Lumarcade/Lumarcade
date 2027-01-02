"""Unified private-space file lifecycle service.

Centralizes:
- Referencing import from the ordinary library into the private space, with
  per-owner serialization + row lock to guarantee idempotency and zero duplicate
  ``VaultItem`` rows without requiring a database migration.
- Complete privacy state closure on import (``out_of_library=True``,
  ``hidden=True``, ``public=False``, active ``PhotoShare`` revocation, and
  non-blocking 8002 similarity index invalidation).
- Direct uploads (including target-folder writes with rollback cleanup on DB
  failure).
- Moving items to/from the private trash.
- Restoring items back into the main library (atomic: failure never deletes the
  ``VaultItem``).
- Permanently purging trashed items (disk unlink first: failure never drops DB
  records).
- Single-item and album deletion.
"""

from __future__ import annotations

import logging
import os
import shutil
import threading
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from api.mime import VIDEO_EXTENSIONS, extension
from api.models.photo import Photo
from api.models.photo_share import PhotoShare
from api.models.user import User
from api.photos.paths import library_roots
from api.vault import access_policy, storage, thumbnails, unlock
from api.vault.models import VaultAlbum, VaultItem, VaultSpace

logger = logging.getLogger(__name__)

_OWNER_LOCKS_GUARD = threading.Lock()
_OWNER_IMPORT_LOCKS: dict[int, threading.RLock] = {}


def owner_import_lock(owner_id: int) -> threading.RLock:
    """Process-local re-entrant lock serializing vault imports per owner."""
    with _OWNER_LOCKS_GUARD:
        lock = _OWNER_IMPORT_LOCKS.get(owner_id)
        if lock is None:
            lock = threading.RLock()
            _OWNER_IMPORT_LOCKS[owner_id] = lock
        return lock


def invalidate_similarity_index(
    owner: User, *, image_hashes: Sequence[str] = ()
) -> bool:
    """Best-effort invalidation of the user's 8002 similarity index.

    Never raises and never blocks the import flow if sidecar 8002 is stopped or
    returns an error. Disabled in test settings by default unless explicitly
    enabled by a test with mocks.
    """
    if not getattr(settings, "SIMILARITY_INDEX_INVALIDATION_ENABLED", True):
        return False
    try:
        from api.search import similarity

        similarity.forget_similarity_index(owner.pk)
        return True
    except Exception as exc:
        logger.warning(
            "vault: failed to invalidate similarity index for user %s (hashes=%s): %s",
            owner.pk,
            len(image_hashes),
            exc,
        )
        return False


def _main_path(photo: Photo) -> str | None:
    main = photo.main_file
    if main is None or not main.path:
        return None
    return main.path if os.path.exists(main.path) else None


def import_photos(
    owner: User, album: VaultAlbum | None, photos: list[Photo]
) -> dict[str, list[str] | int]:
    """Import library photos into the private space by reference, idempotently.

    Protected by a per-owner in-process lock and a ``select_for_update`` lock on
    the owner's ``VaultSpace`` row inside ``transaction.atomic()`` so concurrent
    or repeated calls never create duplicate ``VaultItem`` records for the same
    ``photo`` or normalized ``source_path``.
    """
    imported: list[tuple[VaultItem, str, str]] = []
    skipped: list[str] = []
    photo_ids = [photo.pk for photo in photos]

    with owner_import_lock(owner.pk):
        with transaction.atomic():
            space = unlock.space_for(owner)
            VaultSpace.objects.select_for_update().filter(pk=space.pk).first()

            already_photo_ids = set(
                VaultItem.objects.owned_by(owner)
                .filter(photo_id__in=photo_ids)
                .values_list("photo_id", flat=True)
            )
            already_source_paths: set[str] = set()
            existing_paths = (
                VaultItem.objects.owned_by(owner)
                .exclude(source_path="")
                .values_list("source_path", flat=True)
            )
            for existing_path in existing_paths:
                already_source_paths.update(
                    access_policy.norm_path_variants(existing_path)
                )

            for photo in photos:
                path = _main_path(photo)
                path_variants = (
                    access_policy.norm_path_variants(path) if path is not None else set()
                )
                if (
                    path is None
                    or photo.pk in already_photo_ids
                    or bool(path_variants & already_source_paths)
                ):
                    skipped.append(photo.image_hash)
                    continue
                media_type = (
                    VaultItem.VIDEO
                    if extension(path) in VIDEO_EXTENSIONS
                    else VaultItem.PHOTO
                )
                item = VaultItem.objects.create(
                    album=album,
                    owner=owner,
                    name=os.path.basename(path),
                    media_type=media_type,
                    size=photo.size or 0,
                    photo=photo,
                    source_path=path,
                )
                already_photo_ids.add(photo.pk)
                already_source_paths.update(path_variants)
                imported.append((item, path, photo.image_hash))

            if imported:
                imported_photo_ids = [
                    item.photo_id for item, _, _ in imported if item.photo_id is not None
                ]
                Photo.objects.filter(pk__in=imported_photo_ids).update(
                    out_of_library=True,
                    out_of_library_at=timezone.now(),
                    hidden=True,
                    public=False,
                    in_trashcan=False,
                    trashed_at=None,
                )
                PhotoShare.objects.filter(
                    photo_id__in=imported_photo_ids, enabled=True
                ).update(enabled=False, slug=None, expires_at=None)

    if imported:
        invalidate_similarity_index(
            owner, image_hashes=[image_hash for _, _, image_hash in imported]
        )
        for item, path, _ in imported:
            thumbnails.enqueue_for_item(item, path, photo_id=item.photo_id)

    logger.info(
        "vault: imported %s photos into album %s, skipped %s (queued %s thumbs)",
        len(imported),
        album.pk if album is not None else None,
        len(skipped),
        len(imported),
    )
    return {
        "imported": len(imported),
        "skipped": skipped,
        "queued_thumbs": len(imported),
    }


def store_upload(
    owner: User,
    album: VaultAlbum | None,
    *,
    upload: Any,
    target_folder: Path | None,
    create_vault_item: Any | None = None,
) -> VaultItem:
    """Persist an uploaded file into either ``target_folder`` or vault storage.

    Preserves 1.9.0.27 rollback semantics: if DB row creation fails after writing
    into ``target_folder``, the file is unlinked so no orphan remains on disk.
    """
    make_item = create_vault_item or VaultItem.objects.create
    name = os.path.basename(upload.name or "item")
    media_type = (
        VaultItem.VIDEO if extension(name) in VIDEO_EXTENSIONS else VaultItem.PHOTO
    )
    if target_folder is not None:
        try:
            dest_path, written, md5_hex = storage.write_to_folder_with_md5(
                target_folder, name[:255], upload.chunks()
            )
        except OSError as error:
            raise ValidationError({"file": "The file could not be stored."}) from error
        content_hash = f"{md5_hex}{owner.id}"
        try:
            with transaction.atomic():
                from api.directory_watcher.file_handlers import create_new_image

                photo = create_new_image(owner, str(dest_path), hash_value=content_hash)
                if photo is None:
                    raise ValidationError(
                        {"file": "The file could not be stored privately."}
                    )
                updated = Photo.objects.filter(pk=photo.pk).update(
                    out_of_library=True,
                    out_of_library_at=timezone.now(),
                    hidden=True,
                    public=False,
                    in_trashcan=False,
                    trashed_at=None,
                )
                if updated != 1:
                    raise RuntimeError("Failed to hide private photo.")
                item = make_item(
                    album=album,
                    owner=owner,
                    name=dest_path.name[:255],
                    media_type=media_type,
                    size=written,
                    photo=photo,
                    source_path=str(dest_path),
                )
        except ValidationError:
            try:
                os.unlink(dest_path)
            except OSError:
                pass
            raise
        except Exception as error:
            try:
                os.unlink(dest_path)
            except OSError:
                pass
            raise APIException("The file could not be stored privately.") from error
        thumbnails.enqueue_for_item(item, str(dest_path), photo_id=photo.pk)
        return item

    item = make_item(
        album=album,
        owner=owner,
        name=name[:255],
        media_type=media_type,
        size=upload.size,
    )
    try:
        written, _md5_hex = storage.write_item_with_md5(
            owner.pk, item.stored_name, upload.chunks()
        )
    except OSError as error:
        item.delete()
        raise ValidationError({"file": "The file could not be stored."}) from error
    item.size = written
    item.save(update_fields=["size"])
    thumbnails.enqueue_for_item(
        item, str(storage.item_path(item.owner_id, item.stored_name))
    )
    return item


def trash_items(owner: User, item_ids: Sequence[int], *, trashed: bool) -> int:
    """Move vault items into or out of the private space's trash."""
    return (
        VaultItem.objects.owned_by(owner)
        .filter(pk__in=item_ids)
        .update(trashed_at=timezone.now() if trashed else None)
    )


def move_out_items(
    owner: User,
    item_ids: Sequence[int],
    *,
    photo_owned_by: Any | None = None,
) -> dict[str, Any]:
    """Restore vault items back into the main library atomically.

    If restoring the ``Photo`` record or copying the file fails, the ``VaultItem``
    is preserved and the item is reported in ``failed``.
    """
    owned_photos = photo_owned_by or Photo.objects.owned_by
    items = list(VaultItem.objects.owned_by(owner).filter(pk__in=item_ids))
    moved = 0
    failed: list[dict[str, object]] = []
    for item in items:
        if item.photo_id is not None:
            try:
                with transaction.atomic():
                    updated = (
                        owned_photos(owner)
                        .filter(pk=item.photo_id)
                        .update(
                            out_of_library=False,
                            out_of_library_at=None,
                            hidden=False,
                        )
                    )
                    if updated != 1:
                        raise RuntimeError("Associated library photo not found.")
                    item.delete()
            except Exception as exc:
                failed.append({"id": item.pk, "name": item.name, "reason": str(exc)})
                continue
            moved += 1
        elif item.source_path:
            if not os.path.exists(item.source_path):
                failed.append(
                    {
                        "id": item.pk,
                        "name": item.name,
                        "reason": "Source file not found on disk.",
                    }
                )
                continue
            try:
                with transaction.atomic():
                    from api.directory_watcher.file_handlers import create_new_image

                    photo = create_new_image(owner, item.source_path)
                    if photo is None:
                        raise RuntimeError("Failed to create library photo record.")
                    owned_photos(owner).filter(pk=photo.pk).update(
                        out_of_library=False,
                        out_of_library_at=None,
                        hidden=False,
                    )
                    item.delete()
            except Exception as exc:
                failed.append({"id": item.pk, "name": item.name, "reason": str(exc)})
                continue
            moved += 1
        else:
            roots = library_roots(owner)
            if not roots:
                failed.append(
                    {
                        "id": item.pk,
                        "name": item.name,
                        "reason": "No library folder configured.",
                    }
                )
                continue
            src = storage.item_path(item.owner_id, item.stored_name)
            if not src.exists():
                failed.append(
                    {
                        "id": item.pk,
                        "name": item.name,
                        "reason": "Source file not found on disk.",
                    }
                )
                continue
            dest_path: Path | None = None
            try:
                dest_dir = Path(roots[0]) / "uploads"
                dest_dir.mkdir(parents=True, exist_ok=True)
                with open(src, "rb") as handle:
                    dest_path, _ = storage.write_to_folder(
                        dest_dir,
                        item.name,
                        iter(lambda: handle.read(1024 * 1024), b""),
                    )
                with transaction.atomic():
                    from api.directory_watcher.file_handlers import create_new_image

                    photo = create_new_image(owner, str(dest_path))
                    if photo is None:
                        raise RuntimeError("Failed to create library photo record.")
                    owned_photos(owner).filter(pk=photo.pk).update(
                        out_of_library=False,
                        out_of_library_at=None,
                        hidden=False,
                    )
                    item.source_path = str(dest_path)
                    item.save(update_fields=["source_path"])
                    item.delete()
            except Exception as exc:
                if dest_path is not None and dest_path.exists():
                    try:
                        if not src.exists():
                            shutil.move(str(dest_path), str(src))
                        else:
                            os.unlink(dest_path)
                    except OSError:
                        pass
                failed.append({"id": item.pk, "name": item.name, "reason": str(exc)})
                continue
            try:
                src.unlink(missing_ok=True)
            except OSError:
                pass
            try:
                storage.delete_thumb(item)
            except OSError:
                pass
            moved += 1
    return {"moved": moved, "failed": failed, "failed_count": len(failed)}


def purge_items(
    owner: User,
    item_ids: Sequence[int],
    *,
    unlink_fn: Any | None = None,
) -> dict[str, Any]:
    """Permanently delete trashed vault items and their underlying files.

    Unlinks from disk first; ``FileNotFoundError`` is ignored, while any other
    ``OSError`` aborts that item without modifying the database.
    """
    do_unlink = unlink_fn or os.unlink
    items = list(
        VaultItem.objects.owned_by(owner).filter(
            pk__in=item_ids, trashed_at__isnull=False
        )
    )
    purged = 0
    failed: list[dict[str, object]] = []
    for item in items:
        disk_path: str | Path = (
            item.source_path
            if item.source_path
            else storage.item_path(item.owner_id, item.stored_name)
        )
        try:
            do_unlink(disk_path)
        except FileNotFoundError:
            pass
        except OSError as exc:
            failed.append({"id": item.pk, "name": item.name, "reason": str(exc)})
            continue
        photo_id = item.photo_id
        with transaction.atomic():
            if photo_id is not None:
                item.photo = None
                item.save(update_fields=["photo"])
            item.delete()
            if photo_id is not None:
                Photo.objects.owned_by(owner).filter(pk=photo_id).delete()
        try:
            storage.delete_thumb(item)
        except OSError:
            pass
        purged += 1
    return {"purged": purged, "failed": failed, "failed_count": len(failed)}


def delete_item(owner: User, item: VaultItem) -> None:
    """Delete one vault item (restoring referenced library photo if any)."""
    storage.delete_item(item)
    item.delete()


def delete_album(owner: User, album: VaultAlbum) -> None:
    """Delete a vault album and every item inside it."""
    for item in VaultItem.objects.owned_by(owner).filter(album=album):
        storage.delete_item(item)
    album.delete()
