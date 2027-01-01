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


LANDMARK_SHA256 = "7d6e82dee82a1dca5fbddb282b3cc74571833a530de317fc22ae325c3358beeb"
NSFW_DETECTOR_SHA256 = "d9afb1e057104e6cc8616d174f0f6a8b8b0389c839eea7d5efa4bdf1a77efd27"

COMPONENTS: dict[str, ComponentSpec] = {
    "portrait_landmarks": ComponentSpec(
        id="portrait_landmarks",
        name="Portrait eye and pose detection",
        description="Optional eye closure and head pose checks for burst selection.",
        source_url="https://huggingface.co/senty-au/face_landmarks_detector-ONNX/resolve/main/onnx/model.onnx",
        estimated_size_mb=5,
        binary_relpath="landmarks.onnx",
        kind="binary",
    ),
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
    "aigc_detector": ComponentSpec(
        id="aigc_detector",
        name="AIGC visual detector (ONNX)",
        description="Optional lightweight ONNX model to detect AI-generated photos and video frames locally.",
        source_url="https://huggingface.co/Organika/sdxl-detector/resolve/main/onnx/model.onnx",
        estimated_size_mb=95,
        binary_relpath="aigc_detector.onnx",
        kind="binary",
    ),
    "nsfw_detector": ComponentSpec(
        id="nsfw_detector",
        name="NSFW local safety detector (ONNX)",
        description="Optional lightweight ONNX model to flag sensitive photos and video frames locally.",
        source_url="https://huggingface.co/onnx-community/nsfw_image_detection-ONNX/resolve/main/onnx/model_quantized.onnx",
        estimated_size_mb=84,
        binary_relpath="nsfw_detector.onnx",
        kind="binary",
    ),
    "watermark_remover": ComponentSpec(
        id="watermark_remover",
        name="LaMa image watermark remover (ONNX)",
        description="Optional ONNX inpainting model for high-quality local watermark removal.",
        source_url="https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
        estimated_size_mb=198,
        binary_relpath="lama_fp32.onnx",
        kind="binary",
    ),
}
