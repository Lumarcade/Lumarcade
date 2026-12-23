# Lumarcade

[English](README.md) | [简体中文](README.zh-CN.md)

**基于 LibrePhotos 深度定制的 Windows 本地智能相册，新增私密空间漫游/联播与 ComfyUI 局部 AI 修复。**

自托管、开箱即用：照片、视频、人脸、搜索索引与 AI 模型全部留在本机，不依赖云服务。

[![Release](https://img.shields.io/github/v/release/YuQueMAX/Lumarcade?label=release&color=6c5ce7)](https://github.com/YuQueMAX/Lumarcade/releases)
[![Downloads](https://img.shields.io/github/downloads/YuQueMAX/Lumarcade/total?color=00b894)](https://github.com/YuQueMAX/Lumarcade/releases)
[![License](https://img.shields.io/github/license/YuQueMAX/Lumarcade?color=0984e3)](LICENSE)

[官网](https://lumarcade.asia) · [下载最新版](https://github.com/YuQueMAX/Lumarcade/releases/latest) · [全部版本](https://github.com/YuQueMAX/Lumarcade/releases) · [上游 LibrePhotos](https://github.com/LibrePhotos/librephotos)

![Lumarcade 时间线](assets/readme/timeline.webp)

## 对比上游新增功能

Lumarcade 以 LibrePhotos 1.8.0 为基线，保留上游的照片编辑器、RAW、语义搜索、ThumbHash、内存优化等全部能力，并在此之上补齐了本地视频库与 Windows 单机使用最缺的部分：

| 能力 | 上游 LibrePhotos 1.8.0 | Lumarcade |
| --- | --- | --- |
| Windows 交付 | Docker、源码、官方安装器 | 免安装 zip，解压即用；托盘、开机自启、实例锁容错、旧数据目录自动迁移 |
| 私密空间 | 无 | 主站之外独立端口的私密站，口令解锁、三分钟自动锁定；时间线、相册、搜索、漫游、联播完整可用 |
| 漫游 | 无 | 每次随机 5 张，最近看过的 50 张不重复；可只看视频，也能在私密站里漫游 |
| 联播与续播 | 普通播放器 | 视频连续播放；跨设备记录进度，下次打开提示「从这继续」 |
| 视频转码 | 浏览器原生播放 | 不能播才转码，边转边播，磁盘 LRU 缓存默认 10 GB，可设置上限与清空 |
| AI 局部时序修复 | 无 | 在画面上框选区域，交本机 ComfyUI 做时序修复（需自备 ComfyUI 与模型） |
| 中文 | 完整 zh_Hans | 统一术语，71 条服务端报错汉化，中文字体栈与中英混排，合集名中文化 |
| 库体检 | 部分检查 | 缺文件、缺缩略图、未读视频、缺详情分开统计，给出可操作清单 |
| 局域网 / HTTPS | Docker 场景 | 访问地址卡片、证书生成命令、CSRF 来源自动配置，手机可直接访问 |
| PWA / 分享上传 | 无 | 装到主屏、系统分享直接上传、离线提示，手机端底部三栏与 44px 点按目标 |
| 备份 | SQLite 自动备份 | 托盘一键备份、每日备份、异地复制保留 3 份，`check` 输出安装健康报告 |

## 实机截图

**漫游**：每批随机 5 张，最近看过的 50 张不重复，也可以只看视频。

![漫游](assets/readme/roam.webp)

**私密空间**：主站之外的独立端口，口令解锁，三分钟无操作自动锁定。

![私密空间](assets/readme/vault-lock.webp)

> 截图使用程序生成的演示库，不含任何真实照片或个人数据。

## 上游贡献

定制过程中顺手修的问题已提回上游并合并：

- [#3305 fix(thumbnails): seek before opening a video](https://github.com/LibrePhotos/librephotos/pull/3305)
- [#3400 feat: add setting to hide memories strip above the timeline](https://github.com/LibrePhotos/librephotos/pull/3400)

## 快速开始

1. 到 [Releases](https://github.com/YuQueMAX/Lumarcade/releases/latest) 下载最新的 `librephotos-<版本>-windows-x64.zip`。
2. 解压后运行 `librephotos\librephotos.exe`，首次启动会自动建库。
3. 在「设置 → 账户与照片文件夹」里选择照片目录，等待扫描与缩略图生成。

数据默认放在 `%LOCALAPPDATA%\Lumarcade`，可用 `--data-dir` 指定到其他磁盘；旧版 `LibrePhotos` 目录会自动迁移。

## 说明

- 私密空间把内容挡在主站与图库之外，但**不是加密**：拿到这台电脑或数据目录的人仍能读到文件。
- AI 局部时序修复依赖本机 ComfyUI（默认 `http://127.0.0.1:8188`），只装程序不装 ComfyUI 时该功能不可用。
- 更完整的功能说明、安装步骤与更新日志见[官网](https://lumarcade.asia)。

## 许可

基于 [LibrePhotos](https://github.com/LibrePhotos/librephotos) 修改。本地定制部分采用 **MITNC-1.0**（LicenseRef-MITNC-1.0，MIT + NO CLAUDE）源码可用协议；上游 LibrePhotos 原有代码保留 MIT License 及原始版权声明。
