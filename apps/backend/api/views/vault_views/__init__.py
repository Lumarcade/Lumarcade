"""Modular HTTP view package for the private space."""

from __future__ import annotations

from api.views.vault_views.albums import (
    VaultAlbumDeleteView,
    VaultAlbumItemsView,
    VaultAlbumView,
)
from api.views.vault_views.auth import (
    VaultGestureView,
    VaultLockView,
    VaultPassphraseView,
    VaultStatusView,
    VaultUnlockView,
)
from api.views.vault_views.common import (
    MAX_UPLOAD_BYTES,
    VAULT_TOKEN,
    VaultSandboxAPIView,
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
from api.views.vault_views.items import (
    VaultImportRequest,
    VaultImportResponse,
    VaultImportView,
    VaultItemDeleteView,
    VaultItemFileView,
    VaultItemNamesView,
    VaultItemPullView,
    VaultItemsMoveOutView,
    VaultItemsPurgeView,
    VaultItemsTrashView,
    VaultItemsView,
    VaultItemThumbView,
    VaultRoamView,
    VaultThumbStatusView,
)
from api.views.vault_views.sandbox import (
    VaultAIRestoreJobStatusView,
    VaultComfyUIStartView,
    VaultDuplicatesResolveView,
    VaultDuplicatesView,
    VaultItemAIRestoreStartView,
    VaultItemWatermarkDetectView,
    VaultItemWatermarkRemoveView,
    VaultOcrScanView,
    VaultOcrView,
    VaultReviewActionView,
    VaultReviewListView,
    VaultReviewScanView,
)

__all__ = [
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
    # Auth views
    "VaultStatusView",
    "VaultPassphraseView",
    "VaultGestureView",
    "VaultUnlockView",
    "VaultLockView",
    # Album views
    "VaultAlbumView",
    "VaultAlbumItemsView",
    "VaultAlbumDeleteView",
    # Item views
    "VaultRoamView",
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
    # Sandbox views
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
