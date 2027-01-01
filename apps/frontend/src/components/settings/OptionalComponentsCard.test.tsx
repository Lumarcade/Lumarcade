import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { OptionalComponentInfo } from "../../api_client/admin/hooks/useOptionalComponents";
import i18n from "../../i18n";
import { OptionalComponentsCard } from "./OptionalComponentsCard";

const stubs = vi.hoisted(() => ({
  components: [] as OptionalComponentInfo[],
}));

vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({
  useOptionalComponentsQuery: () => ({ data: stubs.components }),
  useRemoveOptionalComponentMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useInstallOptionalComponentMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useStartComfyUIMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useCancelOptionalComponentMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
}));

let container: HTMLDivElement | null = null;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("zh_Hans");
});

afterEach(() => {
  container?.remove();
  container = null;
  stubs.components = [];
});

describe("OptionalComponentsCard localization & configured_offline", () => {
  it("renders Chinese translations for all components and configured_offline badge for ComfyUI", async () => {
    stubs.components = [
      {
        id: "portrait_landmarks",
        name: "Portrait eye and pose detection",
        description: "Optional eye closure and head pose checks for burst selection.",
        source_url: "https://example.test/landmarks.onnx",
        estimated_size_mb: 5,
        kind: "binary",
        status: "not_installed",
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        installed_path: null,
        error: null,
      },
      {
        id: "cloudflared",
        name: "Cloudflare Tunnel (cloudflared)",
        description: "Official Cloudflare Tunnel client for secure remote access without router port forwarding.",
        source_url: "https://example.test/cloudflared.exe",
        estimated_size_mb: 38,
        kind: "binary",
        status: "not_installed",
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        installed_path: null,
        error: null,
      },
      {
        id: "comfyui",
        name: "ComfyUI + LTX-Video AI 修复",
        description: "Local ComfyUI inference server and LTX-Video 2B models for AI temporal restoration.",
        source_url: "https://example.test/comfyui",
        estimated_size_mb: 11200,
        kind: "service",
        status: "configured_offline",
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        installed_path: "http://127.0.0.1:8188",
        error: null,
      },
    ];

    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <OptionalComponentsCard />
        </MantineProvider>
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("外网访问（内网穿透）");
    expect(text).toContain("已配置 · 未启动");
    expect(text).toContain("本机已配置 ComfyUI，目前未启动");
    expect(text).not.toContain("Official Cloudflare Tunnel client");
    expect(text).not.toContain("Local ComfyUI inference server");
  });
});
