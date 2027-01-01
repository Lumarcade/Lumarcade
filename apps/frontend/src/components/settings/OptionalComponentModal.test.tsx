import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OptionalComponentInfo } from "../../api_client/admin/hooks/useOptionalComponents";
import { OptionalComponentModal } from "./OptionalComponentModal";

const stubs = vi.hoisted(() => ({
  install: vi.fn<(id: string) => void>(),
  cancel: vi.fn<(id: string) => void>(),
  start: vi.fn<() => void>(),
}));

vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({
  useInstallOptionalComponentMutation: () => ({ mutate: stubs.install, isPending: false }),
  useStartComfyUIMutation: () => ({ mutate: stubs.start, isPending: false }),
  useCancelOptionalComponentMutation: () => ({ mutate: stubs.cancel, isPending: false }),
}));

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
  stubs.install.mockClear();
  stubs.cancel.mockClear();
});

const baseComp: OptionalComponentInfo = {
  id: "cloudflared",
  name: "Cloudflare Tunnel (cloudflared)",
  description: "Tunnel",
  source_url: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  estimated_size_mb: 38,
  kind: "binary",
  status: "not_installed",
  downloaded_bytes: 0,
  total_bytes: 0,
  percent: 0,
  installed_path: null,
  error: null,
};

describe("OptionalComponentModal (#19)", () => {
  it("shows confirm -> progress -> cancel -> error retry -> ready states", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onClose = vi.fn<() => void>();

    const renderState = async (comp: OptionalComponentInfo) => {
      await act(async () => {
        root.render(
          <MantineProvider>
            <OptionalComponentModal opened onClose={onClose} component={comp} />
          </MantineProvider>
        );
      });
    };

    await renderState(baseComp);
    const startBtn = document.querySelector<HTMLButtonElement>('[data-testid="optional-component-start-btn"]');
    expect(startBtn).not.toBeNull();
    await act(async () => {
      startBtn?.click();
    });
    expect(stubs.install).toHaveBeenCalledWith("cloudflared");

    await renderState({
      ...baseComp,
      status: "downloading",
      downloaded_bytes: 19 * 1024 * 1024,
      total_bytes: 38 * 1024 * 1024,
      percent: 50,
    });
    expect(document.querySelector('[data-testid="optional-component-progress"]')).not.toBeNull();
    const cancelBtn = document.querySelector<HTMLButtonElement>('[data-testid="optional-component-cancel-btn"]');
    await act(async () => {
      cancelBtn?.click();
    });
    expect(stubs.cancel).toHaveBeenCalledWith("cloudflared");

    await renderState({ ...baseComp, status: "error", error: "Network timeout" });
    expect(document.querySelector('[data-testid="optional-component-error"]')?.textContent).toContain(
      "Network timeout"
    );

    await renderState({ ...baseComp, status: "installed", percent: 100 });
    expect(document.querySelector('[data-testid="optional-component-ready"]')).not.toBeNull();
  });

  it("offers automatic start only for a configured offline ComfyUI", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MantineProvider>
          <OptionalComponentModal
            opened
            onClose={() => {}}
            component={{
              ...baseComp,
              id: "comfyui",
              kind: "service",
              status: "configured_offline",
              can_auto_start: true,
            }}
          />
        </MantineProvider>
      );
    });
    const button = document.querySelector<HTMLButtonElement>('[data-testid="comfyui-auto-start"]');
    expect(button).not.toBeNull();
    await act(async () => button?.click());
    expect(stubs.start).toHaveBeenCalledOnce();
  });

  it("shows local check wording instead of download wording for service components", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <OptionalComponentModal
            opened
            onClose={vi.fn<() => void>()}
            component={{
              ...baseComp,
              id: "comfyui",
              name: "ComfyUI + LTX-Video AI 修复",
              kind: "service",
              estimated_size_mb: 11200,
            }}
          />
        </MantineProvider>
      );
    });

    const startBtn = document.querySelector<HTMLButtonElement>('[data-testid="optional-component-start-btn"]');
    expect(startBtn?.textContent).toContain("optionalComponents.checkLocal");
    expect(document.body.textContent).toContain("optionalComponents.checkConfirmBody");
    await act(async () => {
      startBtn?.click();
    });
    expect(stubs.install).toHaveBeenCalledWith("comfyui");
  });

  it("shows configured_offline alert and structured comfyui_unreachable error key", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <OptionalComponentModal
            opened
            onClose={vi.fn<() => void>()}
            component={{
              ...baseComp,
              id: "comfyui",
              kind: "service",
              status: "configured_offline",
            }}
          />
        </MantineProvider>
      );
    });
    expect(document.querySelector('[data-testid="optional-component-offline"]')?.textContent).toContain(
      "optionalComponents.configuredOfflineHint"
    );

    await act(async () => {
      root.render(
        <MantineProvider>
          <OptionalComponentModal
            opened
            onClose={vi.fn<() => void>()}
            component={{
              ...baseComp,
              id: "comfyui",
              kind: "service",
              status: "error",
              error: "comfyui_unreachable",
            }}
          />
        </MantineProvider>
      );
    });
    expect(document.querySelector('[data-testid="optional-component-error"]')?.textContent).toContain(
      "optionalComponents.errors.comfyui_unreachable"
    );
  });
});
