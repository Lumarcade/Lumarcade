# Lumarcade

[English](README.md) | [简体中文](README.zh-CN.md)

**A deeply customized Windows local smart photo library based on LibrePhotos, featuring a Private Vault with roaming/continuous playback and ComfyUI local AI temporal inpainting.**

Self-hosted and ready out of the box: your photos, videos, faces, search index, and AI models all stay on your local machine—no cloud required.

[![Release](https://img.shields.io/github/v/release/YuQueMAX/Lumarcade?label=release&color=6c5ce7)](https://github.com/YuQueMAX/Lumarcade/releases)
[![Downloads](https://img.shields.io/github/downloads/YuQueMAX/Lumarcade/total?color=00b894)](https://github.com/YuQueMAX/Lumarcade/releases)
[![License](https://img.shields.io/github/license/YuQueMAX/Lumarcade?color=0984e3)](LICENSE)

[Website](https://lumarcade.asia) · [Latest Release](https://github.com/YuQueMAX/Lumarcade/releases/latest) · [All Releases](https://github.com/YuQueMAX/Lumarcade/releases) · [Upstream LibrePhotos](https://github.com/LibrePhotos/librephotos)

![Lumarcade Timeline](assets/readme/timeline.webp)

## What's New vs. Upstream

Built on LibrePhotos 1.8.0, Lumarcade retains all upstream features (photo editor, RAW support, semantic search, ThumbHash, memory optimizations) and fills the biggest gaps for local video libraries and single-machine Windows use:

| Feature | Upstream LibrePhotos 1.8.0 | Lumarcade |
| --- | --- | --- |
| Windows Delivery | Docker, source, official installer | Portable zip, extract and run; tray icon, autostart, resilient instance lock, auto-migration of legacy data directories |
| Private Vault | None | Separate vault site on its own port outside the main app; passcode unlock with 3-minute auto-lock; full timeline, albums, search, roaming, and continuous playback |
| Roam | None | 5 random items per batch, no repeats among the last 50 viewed; supports video-only mode and works inside the Private Vault |
| Continuous Playback & Resume | Standard player | Auto-advances through videos; syncs progress across devices and prompts "Resume from here" next time |
| Video Transcoding | Browser-native playback | Transcodes only when needed with streaming playback; disk LRU cache (10 GB default) with configurable limit and one-click clear |
| AI Local Temporal Inpainting | None | Draw a mask region on a frame and send it to local ComfyUI for temporal repair (requires your own ComfyUI & models) |
| Chinese Localization | Full `zh_Hans` | Unified terminology, 71 localized server error messages, CJK font stack & mixed typesetting, localized collection names |
| Library Health Check | Partial checks | Separates missing files, missing thumbnails, unread videos, and missing metadata into actionable lists |
| LAN / HTTPS | Docker-oriented | Access URL card, certificate command generator, automatic CSRF origin setup for easy phone access |
| PWA / Share Upload | None | Install to home screen, upload via system share sheet, offline notice, mobile 3-tab bottom bar & 44px touch targets |
| Backups | SQLite auto-backup | One-click tray backup, daily backups, off-site copies (keeps 3), `check` health report |

## Screenshots

**Roam**: 5 random items per batch without repeating the last 50 viewed, with optional video-only mode.

![Roam](assets/readme/roam.webp)

**Private Vault**: Dedicated port separate from the main library, passcode-protected with 3-minute idle auto-lock.

![Private Vault](assets/readme/vault-lock.webp)

> Screenshots use a procedurally generated demo library and contain no real photos or personal data.

## Upstream Contributions

Bug fixes and improvements discovered during customization were contributed back and merged upstream:

- [#3305 fix(thumbnails): seek before opening a video](https://github.com/LibrePhotos/librephotos/pull/3305)
- [#3400 feat: add setting to hide memories strip above the timeline](https://github.com/LibrePhotos/librephotos/pull/3400)

## Quick Start

1. Download the latest `librephotos-<version>-windows-x64.zip` from [Releases](https://github.com/YuQueMAX/Lumarcade/releases/latest).
2. Extract it and run `librephotos\librephotos.exe`; the database is initialized automatically on first launch.
3. Choose your photo folder under **Settings → Account & Photo Folders**, then wait for scanning and thumbnail generation.

Data is stored in `%LOCALAPPDATA%\Lumarcade` by default (override with `--data-dir`). Legacy `LibrePhotos` data directories are migrated automatically.

## Notes

- The Private Vault isolates content from the main app and gallery, **not encryption**: anyone with access to this PC or its data directory can still read the files.
- AI local temporal inpainting requires a local ComfyUI instance (default `http://127.0.0.1:8188`); without ComfyUI installed, this feature is unavailable.
- For full documentation, installation steps, and changelogs, visit the [official website](https://lumarcade.asia).

## License

Modified from [LibrePhotos](https://github.com/LibrePhotos/librephotos). Local customizations are released under **MITNC-1.0** (`LicenseRef-MITNC-1.0`, MIT + NO CLAUDE) source-available license; upstream LibrePhotos code retains its original MIT License and copyright notices.
