import { ApiClientProvider, createApiClient } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WatermarkRemoverModal } from "./WatermarkRemoverModal";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const mockMutate = vi.fn<(id: string) => void>();

vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({
  useOptionalComponentsQuery: () => ({
    data: [
      {
        id: "watermark_remover",
        name: "LaMa image watermark remover (ONNX)",
        description: "Optional ONNX inpainting model.",
        source_url: "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
        estimated_size_mb: 198,
        kind: "binary",
        status: "not_installed",
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        installed_path: null,
        error: null,
      },
    ],
  }),
  useInstallOptionalComponentMutation: () => ({ mutate: mockMutate, isPending: false }),
  useStartComfyUIMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useCancelOptionalComponentMutation: () => ({ mutate: mockMutate, isPending: false }),
}));

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
});

function hasSaveTrue(val: unknown): boolean {
  return typeof val === "object" && val !== null && Reflect.get(val, "save") === true;
}

function makeClient(calls: Array<{ url: string; body: unknown }>) {
  return createApiClient({
    baseUrl: "http://localhost:8000",
    tokens: {
      getAccessToken: () => "tok",
      getRefreshToken: () => null,
      setAccessToken() {},
      clearTokens() {},
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });
      if (url.includes("/watermark/detect/")) {
        return new Response(
          JSON.stringify({
            regions: [{ x: 0.72, y: 0.84, w: 0.24, h: 0.12, confidence: 0.82, corner: "bottom_right" }],
            image_width: 800,
            image_height: 600,
            lama_installed: false,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("/watermark/remove/")) {
        const isSave = hasSaveTrue(body);
        return new Response(
          JSON.stringify({
            preview_data_url: "data:image/jpeg;base64,/9j/4AAQ",
            engine_used: "opencv_fast",
            lama_installed: false,
            fallback_reason: "model_not_installed",
            saved: isSave,
            new_image_hash: isSave ? "clean-copy-hash" : null,
            output_filename: isSave ? "photo_clean.jpg" : null,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch,
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function byTestId(id: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

describe("WatermarkRemoverModal", () => {
  it("shows download banner when model is uninstalled, auto-detects, previews, and saves non-destructive copy", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const client = makeClient(calls);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onClose = vi.fn<() => void>();
    const onPhotoSelect = vi.fn<(hash: string) => void>();

    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ApiClientProvider client={client}>
            <MantineProvider>
              <WatermarkRemoverModal
                opened
                onClose={onClose}
                imageHash="abc123"
                filename="photo.jpg"
                onPhotoSelect={onPhotoSelect}
              />
            </MantineProvider>
          </ApiClientProvider>
        </QueryClientProvider>
      );
    });
    await flush();

    expect(byTestId("watermark-model-banner")).not.toBeNull();
    expect(byTestId("watermark-download-model-btn")).not.toBeNull();
    expect(byTestId("watermark-mask-canvas")).not.toBeNull();

    await act(async () => {
      byTestId("watermark-detect-btn")?.click();
    });
    await flush();
    expect(calls.some(c => c.url.includes("/watermark/detect/"))).toBe(true);

    await act(async () => {
      byTestId("watermark-preview-btn")?.click();
    });
    await flush();
    expect(byTestId("watermark-preview-img")).not.toBeNull();
    expect(byTestId("watermark-compare-toggle")).not.toBeNull();
    expect(byTestId("watermark-engine-badge")).not.toBeNull();

    await act(async () => {
      byTestId("watermark-save-btn")?.click();
    });
    await flush();
    expect(byTestId("watermark-saved-alert")).not.toBeNull();
    const saveCall = calls.find(c => c.url.includes("/watermark/remove/") && hasSaveTrue(c.body));
    expect(saveCall).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });
});
