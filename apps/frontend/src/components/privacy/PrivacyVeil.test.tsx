import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrivacyVeilProvider, useOptionalPrivacyVeil, usePrivacyVeil } from "./PrivacyVeilContext";
import { PrivacyVeilOverlay } from "./PrivacyVeilOverlay";

beforeAll(() => {
  globalThis.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const lockVaultSpy = vi.fn<() => void>();
const isPrivateDoorMock = vi.fn<() => boolean>(() => false);

vi.mock("../../api_client/vault/hooks", () => ({
  useLockVaultMutation: () => ({ mutate: lockVaultSpy }),
}));

vi.mock("../../util/privateDoor", () => ({
  isPrivateDoor: () => isPrivateDoorMock(),
}));

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
  localStorage.clear();
  lockVaultSpy.mockClear();
  isPrivateDoorMock.mockReturnValue(false);
});

function Probe({ onPause }: { onPause: () => void }) {
  const { activateVeil } = usePrivacyVeil();
  return (
    <>
      <video data-testid="probe-video" onPause={onPause} />
      <button type="button" data-testid="trigger-veil" onClick={activateVeil}>
        Hide
      </button>
    </>
  );
}

describe("PrivacyVeil / Boss Key (#13)", () => {
  it.each(["Android 14; vivo Mobile EdgA", "iPhone"])("disables the veil on %s", async userAgent => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    function MobileProbe() {
      const veil = useOptionalPrivacyVeil();
      return <video data-enabled={String(Boolean(veil))} />;
    }
    try {
      await act(async () => {
        root.render(
          <PrivacyVeilProvider>
            <MobileProbe />
            <PrivacyVeilOverlay />
          </PrivacyVeilProvider>
        );
      });
      const video = container.querySelector("video");
      expect(video?.dataset.enabled).toBe("false");
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(video?.muted).toBe(false);
      expect(document.querySelector('[data-testid="privacy-veil-overlay"]')).toBeNull();
    } finally {
      ua.mockRestore();
      await act(async () => root.unmount());
    }
  });

  it("activates on double-Esc, pauses & mutes all videos, switches disguise mode, and restores", async () => {
    vi.useFakeTimers();
    try {
      container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const qc = new QueryClient();
      const onPause = vi.fn<() => void>();

      await act(async () => {
        root.render(
          <QueryClientProvider client={qc}>
            <MantineProvider>
              <PrivacyVeilProvider>
                <Probe onPause={onPause} />
                <PrivacyVeilOverlay />
              </PrivacyVeilProvider>
            </MantineProvider>
          </QueryClientProvider>
        );
      });

      const video = container.querySelector<HTMLVideoElement>('[data-testid="probe-video"]');
      expect(video).not.toBeNull();
      if (!video) return;
      video.muted = false;
      const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {});

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        vi.advanceTimersByTime(100);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });

      expect(document.querySelector('[data-testid="privacy-veil-overlay"]')).not.toBeNull();
      expect(video.muted).toBe(true);
      expect(pauseSpy).toHaveBeenCalled();

      const restoreBtn = document.querySelector<HTMLButtonElement>('[data-testid="privacy-veil-restore-btn"]');
      expect(restoreBtn).not.toBeNull();
      await act(async () => {
        restoreBtn?.click();
      });
      expect(document.querySelector('[data-testid="privacy-veil-overlay"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("locks the private door when activated inside private space", async () => {
    isPrivateDoorMock.mockReturnValue(true);
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const qc = new QueryClient();

    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <MantineProvider>
            <PrivacyVeilProvider>
              <Probe onPause={() => {}} />
              <PrivacyVeilOverlay />
            </PrivacyVeilProvider>
          </MantineProvider>
        </QueryClientProvider>
      );
    });

    await act(async () => {
      container?.querySelector<HTMLButtonElement>('[data-testid="trigger-veil"]')?.click();
    });

    expect(lockVaultSpy).toHaveBeenCalledTimes(1);
  });
});
