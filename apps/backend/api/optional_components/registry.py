"""Definitions for optional heavy components downloaded on demand."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ComponentSpec:
    id: str
    name: str
    description: str
    source_url: str
    estimated_size_mb: int
    binary_relpath: str
    kind: str  # "binary" | "archive" | "service"


COMPONENTS: dict[str, ComponentSpec] = {
    "cloudflared": ComponentSpec(
        id="cloudflared",
        name="Cloudflare Tunnel (cloudflared)",
        description="Official Cloudflare Tunnel client for secure remote access without router port forwarding.",
        source_url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
        estimated_size_mb=38,
        binary_relpath="cloudflared.exe",
        kind="binary",
    ),
    "comfyui": ComponentSpec(
        id="comfyui",
        name="ComfyUI + LTX-Video AI 修复",
        description="Local ComfyUI inference server and LTX-Video 2B models for AI temporal restoration.",
        source_url="https://github.com/comfyanonymous/ComfyUI/releases",
        estimated_size_mb=11200,
        binary_relpath="comfyui_ready.json",
        kind="service",
    ),
}
