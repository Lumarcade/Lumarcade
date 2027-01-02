"""The private space's HTTP surface (compatibility aggregation entry).

Implementations live in :mod:`api.views.vault_views`:
- ``common``: shared helpers, constants, and ``VaultSandboxAPIView``
- ``auth``: status, passphrase, gesture, unlock, and lock views
- ``albums``: album CRUD and album item listing/upload views
- ``items``: roam, media serving, import, items, trash, move-out, purge, names, pull
- ``sandbox``: isolated 8001 duplicates, watermark, AI restore, OCR, and review views

Every previously exported view, permission base class, serializer, helper,
constant, and monkeypatch target is re-exported here for 100% backward
compatibility.
"""

from __future__ import annotations

import os

from api.models.photo import Photo
from api.photos import watermark
from api.vault import importing, lifecycle, media, sandbox_tools, storage, unlock
from api.vault import thumbnails as vault_thumbnails
from api.vault.models import VaultAlbum, VaultItem, VaultSpace
from api.views.vault_views import (
    MAX_UPLOAD_BYTES,
    VAULT_TOKEN,
    VaultAIRestoreJobStatusView,
    VaultAlbumDeleteView,
    VaultAlbumItemsView,
    VaultAlbumView,
    VaultComfyUIStartView,
    VaultDuplicatesResolveView,
    VaultDuplicatesView,
    VaultGestureView,
    VaultImportRequest,
    VaultImportResponse,
    VaultImportView,
    VaultItemAIRestoreStartView,
    VaultItemDeleteView,
    VaultItemFileView,
    VaultItemNamesView,
    VaultItemPullView,
    VaultItemsMoveOutView,
    VaultItemsPurgeView,
    VaultItemsTrashView,
    VaultItemsView,
    VaultItemThumbView,
    VaultItemWatermarkDetectView,
    VaultItemWatermarkRemoveView,
    VaultLockView,
    VaultOcrScanView,
    VaultOcrView,
    VaultPassphraseView,
    VaultReviewActionView,
    VaultReviewListView,
    VaultReviewScanView,
    VaultRoamView,
    VaultSandboxAPIView,
    VaultStatusView,
    VaultThumbStatusView,
    VaultUnlockView,
    _filter_and_sort_vault_items,
    _load_vault_photo_item,
    _require_private_sandbox,
    _resolve_target_folder,
    _status_payload,
    _store_upload,
    _VaultItemFailureSerializer,
    album_of,
    album_payload,
    item_of,
    item_payload,
    require_media,
    token_of,
)

__all__ = [
    # Modules & models (kept for backward-compatible monkeypatching)
    "os",
    "Photo",
    "VaultAlbum",
    "VaultItem",
    "VaultSpace",
    "watermark",
    "importing",
    "lifecycle",
    "media",
    "sandbox_tools",
    "storage",
    "unlock",
    "vault_thumbnails",
    # Constants & base classes
    "VAULT_TOKEN",
    "MAX_UPLOAD_BYTES",
    "VaultSandboxAPIView",
    # Serializers
    "VaultImportRequest",
    "VaultImportResponse",
    "_VaultItemFailureSerializer",
    # Helpers
    "token_of",
    "require_media",
    "album_of",
    "item_of",
    "album_payload",
    "_require_private_sandbox",
    "_filter_and_sort_vault_items",
    "item_payload",
    "_status_payload",
    "_resolve_target_folder",
    "_store_upload",
    "_load_vault_photo_item",
    # Views
    "VaultStatusView",
    "VaultPassphraseView",
    "VaultGestureView",
    "VaultUnlockView",
    "VaultLockView",
    "VaultRoamView",
    "VaultAlbumView",
    "VaultAlbumItemsView",
    "VaultAlbumDeleteView",
    "VaultItemFileView",
    "VaultItemThumbView",
    "VaultThumbStatusView",
    "VaultImportView",
    "VaultItemsView",
    "VaultItemsTrashView",
    "VaultItemsMoveOutView",
    "VaultItemsPurgeView",
    "VaultItemDeleteView",
    "VaultItemNamesView",
    "VaultItemPullView",
    "VaultDuplicatesView",
    "VaultDuplicatesResolveView",
    "VaultItemWatermarkDetectView",
    "VaultItemWatermarkRemoveView",
    "VaultComfyUIStartView",
    "VaultItemAIRestoreStartView",
    "VaultAIRestoreJobStatusView",
    "VaultOcrView",
    "VaultOcrScanView",
    "VaultReviewListView",
    "VaultReviewScanView",
    "VaultReviewActionView",
]
