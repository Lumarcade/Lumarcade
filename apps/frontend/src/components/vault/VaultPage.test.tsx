import { MantineProvider } from "@mantine/core";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { STORAGE_KEYS } from "../../util/storage";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { VaultPage } from "./VaultPage";

const stubs = vi.hoisted(() => ({
  statusData: {
    has_passphrase: true,
    unlocked: true,
    gesture_enabled: false,
    default_unlock_method: "passphrase" as const,
  },
  refetch: vi.fn<() => Promise<unknown>>(),
  lockMutate: vi.fn<(_: unknown, opts?: { onSettled?: () => void }) => void>(),
}));

vi.mock("../../api_client/vault/hooks", () => ({
  useVaultStatusQuery: () => ({
    data: stubs.statusData,
    isLoading: false,
    refetch: stubs.refetch,
  }),
  useLockVaultMutation: () => ({
    mutate: stubs.lockMutate,
    isPending: false,
  }),
}));

vi.mock("./VaultBrowser", () => ({
  VaultBrowser: ({ onLock }: { onLock: () => void }) => (
    <div data-testid="vault-browser">
      <button type="button" onClick={onLock}>
        browser lock
      </button>
    </div>
  ),
}));

vi.mock("./VaultEntryPanel", () => ({
  VaultEntryPanel: ({
    unlocked,
    onEnter,
    onUnlocked,
  }: {
    unlocked: boolean;
    onEnter: () => void;
    onUnlocked: (token: string) => void;
  }) => (
    <div data-testid="vault-entry" data-unlocked={String(unlocked)}>
      <button type="button" onClick={() => onUnlocked("tok-new")}>
        Unlock
      </button>
      {unlocked && (
        <button type="button" onClick={onEnter}>
          Enter
        </button>
      )}
    </div>
  ),
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  localStorage.clear();
  stubs.statusData = {
    has_passphrase: true,
    unlocked: true,
    gesture_enabled: false,
    default_unlock_method: "passphrase",
  };
  stubs.refetch.mockReset().mockResolvedValue(undefined);
  stubs.lockMutate.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container.remove();
});

describe("VaultPage lock and visibility re-check", () => {
  it("clears the stored grant immediately on lock and returns to VaultEntryPanel", async () => {
    localStorage.setItem(STORAGE_KEYS.vaultGrant, JSON.stringify({ token: "tok-1", at: Date.now() }));
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultPage />
        </MantineProvider>
      );
    });

    const enterBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Enter");
    expect(enterBtn).toBeDefined();
    await act(async () => enterBtn?.click());
    expect(container.querySelector('[data-testid="vault-browser"]')).not.toBeNull();

    const lockBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Lock");
    expect(lockBtn).toBeDefined();
    await act(async () => lockBtn?.click());

    expect(stubs.lockMutate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.vaultGrant) ?? "{}")).toEqual({ token: "", at: 0 });
    expect(container.querySelector('[data-testid="vault-browser"]')).toBeNull();
    expect(container.querySelector('[data-testid="vault-entry"]')).not.toBeNull();
  });

  it("drops back to VaultEntryPanel on pageshow/visibilitychange when grant expired", async () => {
    const expiredAt = Date.now() - 4 * 60 * 1000;
    localStorage.setItem(STORAGE_KEYS.vaultGrant, JSON.stringify({ token: "tok-1", at: expiredAt }));
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultPage />
        </MantineProvider>
      );
    });

    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.vaultGrant) ?? "{}")).toEqual({ token: "", at: 0 });
  });

  it("stays on the entry panel after unlocking until Enter is clicked", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultPage />
        </MantineProvider>
      );
    });

    const unlockBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Unlock");
    expect(unlockBtn).toBeDefined();
    await act(async () => unlockBtn?.click());

    expect(container.querySelector('[data-testid="vault-browser"]')).toBeNull();
    expect(container.querySelector('[data-testid="vault-entry"]')?.getAttribute("data-unlocked")).toBe("true");
    const enterBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Enter");
    expect(enterBtn).toBeDefined();
    await act(async () => enterBtn?.click());
    expect(container.querySelector('[data-testid="vault-browser"]')).not.toBeNull();
  });
});
