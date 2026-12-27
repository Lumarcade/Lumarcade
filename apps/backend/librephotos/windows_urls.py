"""Windows extensions. Mount ahead of the router to preserve literal routes."""
from django.urls import path

from api.views import (
    access,
    ai_restore,
    db_backup,
    recovery,
    diagnostics,
    duplicates,
    library_health,
    optional_components,
    photo_cover,
    playback,
    roam,
    scan_triggers,
    transcode_cache,
    vault,
    windows_library,
    windows_story,
)

LOCAL_TOOLS = [
    path('api/windows/photos/<str:image_hash>/similar/', windows_library.SimilarWindowsView.as_view()),
    path('api/windows/story/', windows_story.WindowsStoryView.as_view()),
    path('api/windows/smart-pick/', windows_library.SmartPickView.as_view()),
    path('api/windows/cleanup/', windows_library.CleanupWindowsView.as_view()),
    path('api/windows/blind-box/', windows_library.BlindBoxWindowsView.as_view()),
    path('api/windows/year-compare/', windows_library.YearCompareWindowsView.as_view()),
    path("api/photos/video-date-repair/", windows_library.VideoDateRepairView.as_view()),
    path("api/photos/ocr-drawer/", windows_library.OcrDrawerView.as_view()),
    path("api/video/transcode-cache/", transcode_cache.TranscodeCacheView.as_view()),
    path("api/photos/<uuid:photo_id>/cover/", photo_cover.PhotoCoverView.as_view()),
    path("api/library-health/", library_health.LibraryHealthView.as_view()),
    path("api/db-backup/export/", db_backup.DatabaseBackupExportView.as_view()),
    path("api/photos/rescan-metadata/", scan_triggers.RescanLibraryMetadataView.as_view()),
    path("api/photos/<uuid:photo_id>/playback/", playback.PhotoPlaybackView.as_view()),
    path("api/duplicates/auto-resolve/", duplicates.DuplicateAutoResolveView.as_view()),
    path("api/photos/roam/", roam.PhotoRoamView.as_view(), name="photo_roam"),
    path("api/access/", access.AccessView.as_view(), name="access"),
    path("api/diagnostics/deep/", diagnostics.DiagnosticsDeepStartView.as_view()),
    path("api/diagnostics/deep/<str:job_id>/", diagnostics.DiagnosticsDeepStatusView.as_view()),
    path("api/diagnostics/deep/<str:job_id>/cancel/", diagnostics.DiagnosticsDeepCancelView.as_view()),
    path("api/diagnostics/", diagnostics.Diagnostics.as_view()),
    path("api/db-backup/recovery/", recovery.Recovery.as_view()),
    path("api/db-backup/", db_backup.DatabaseBackupView.as_view(), name="db_backup"),
    path("api/optional-components/", optional_components.OptionalComponentListView.as_view()),
    path(
        "api/optional-components/<str:component_id>/install/",
        optional_components.OptionalComponentInstallView.as_view(),
    ),
    path(
        "api/optional-components/<str:component_id>/cancel/",
        optional_components.OptionalComponentCancelView.as_view(),
    ),
    path(
        "api/optional-components/<str:component_id>/",
        optional_components.OptionalComponentDeleteView.as_view(),
    ),
]

AI_RESTORE = [
    path("api/ai-restore/jobs/<str:job_id>/", ai_restore.AIRestoreJobStatusView.as_view()),
    path("api/ai-restore/config/", ai_restore.AIRestoreConfigView.as_view()),
    path("api/ai-restore/test/", ai_restore.AIRestoreTestView.as_view()),
    path("api/ai-restore/start/", ai_restore.AIRestoreStartView.as_view()),
]

PRIVATE_SPACE = [
    path("api/vault/status/", vault.VaultStatusView.as_view()),
    path("api/vault/passphrase/", vault.VaultPassphraseView.as_view()),
    path("api/vault/gesture/", vault.VaultGestureView.as_view()),
    path("api/vault/unlock/", vault.VaultUnlockView.as_view()),
    path("api/vault/lock/", vault.VaultLockView.as_view()),
    path("api/vault/albums/", vault.VaultAlbumView.as_view()),
    path("api/vault/roam/", vault.VaultRoamView.as_view()),
    path("api/vault/import/", vault.VaultImportView.as_view()),
    path("api/vault/albums/<int:album_id>/", vault.VaultAlbumDeleteView.as_view()),
    path("api/vault/albums/<int:album_id>/items/", vault.VaultAlbumItemsView.as_view()),
    path("api/vault/items/", vault.VaultItemsView.as_view()),
    path("api/vault/items/trash/", vault.VaultItemsTrashView.as_view()),
    path("api/vault/items/move-out/", vault.VaultItemsMoveOutView.as_view()),
    path("api/vault/items/purge/", vault.VaultItemsPurgeView.as_view()),
    path("api/vault/names/", vault.VaultItemNamesView.as_view()),
    path("api/vault/items/<int:item_id>/", vault.VaultItemDeleteView.as_view()),
    path("api/vault/items/<int:item_id>/pull/", vault.VaultItemPullView.as_view()),
    path("api/vault/items/<int:item_id>/file/", vault.VaultItemFileView.as_view()),
    path("api/vault/items/<int:item_id>/thumb/", vault.VaultItemThumbView.as_view()),
]
