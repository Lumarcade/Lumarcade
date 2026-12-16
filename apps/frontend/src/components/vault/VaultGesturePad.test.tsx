import { MantineProvider } from "@mantine/core";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { VaultGesturePad } from "./VaultGesturePad";
import { VaultUnlockPanel } from "./VaultUnlockPanel";

const stubs = vi.hoisted(() => ({
  unlockMutate: vi.fn<(credentials: unknown, opts?: { onSuccess?: (data: { token: string }) => void }) => void>(),
  setPassphraseMutate: vi.fn<() => void>(),
  updateGestureMutate: vi.fn<() => void>(),
}));

vi.mock("../../api_client/vault/hooks", () => ({
  useUnlockVaultMutation: () => ({ mutate: stubs.unlockMutate, isPending: false }),
  useSetVaultPassphraseMutation: () => ({ mutate: stubs.setPassphraseMutate, isPending: false }),
  useUpdateVaultGestureMutation: () => ({ mutate: stubs.updateGestureMutate, isPending: false }),
  useVaultStatusQuery: () => ({
    data: {
      has_passphrase: true,
      unlocked: false,
      expires_at: null,
      has_gesture: true,
      gesture_enabled: true,
      default_unlock_method: "gesture",
    },
  }),
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  stubs.unlockMutate.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
  }
  container?.remove();
});

function dotCoords(index: number) {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return { clientX: col * 78 + 39, clientY: row * 78 + 39 };
}

describe("VaultGesturePad and VaultUnlockPanel", () => {
  it("reports patterns with at least 4 dots and rejects shorter patterns", async () => {
    const onComplete = vi.fn<(pattern: number[]) => void>();
    const onTooShort = vi.fn<() => void>();

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultGesturePad onComplete={onComplete} onTooShort={onTooShort} />
        </MantineProvider>
      );
    });

    const pad = container.querySelector<HTMLDivElement>('[data-testid="vault-gesture-pad"]');
    expect(pad).not.toBeNull();
    if (!pad) throw new Error("vault-gesture-pad not found");
    vi.spyOn(pad, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 234,
      height: 234,
      right: 234,
      bottom: 234,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Short pattern (<4 dots)
    await act(async () => {
      pad?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, ...dotCoords(0) }));
      pad?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...dotCoords(1) }));
      pad?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    expect(onTooShort).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();

    // Valid pattern (0 -> 1 -> 2 -> 5)
    await act(async () => {
      pad?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, ...dotCoords(0) }));
      pad?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...dotCoords(1) }));
      pad?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...dotCoords(2) }));
      pad?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...dotCoords(5) }));
      pad?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    expect(onComplete).toHaveBeenCalledWith([0, 1, 2, 5]);
  });

  it("defaults to gesture mode when gesture is enabled and default, and allows switching to passphrase", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultUnlockPanel hasPassphrase gestureEnabled defaultUnlockMethod="gesture" onUnlocked={() => {}} />
        </MantineProvider>
      );
    });

    expect(container.querySelector('[data-testid="vault-gesture-pad"]')).not.toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();

    const passphraseTab = [...container.querySelectorAll<HTMLElement>("label")].find(el =>
      el.textContent?.includes("Passphrase")
    );
    await act(async () => {
      passphraseTab?.click();
    });

    expect(container.querySelector('[data-testid="vault-gesture-pad"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });
});
