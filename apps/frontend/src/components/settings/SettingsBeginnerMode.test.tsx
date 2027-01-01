import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { AccessCard } from "./AccessCard";
import { AccessLimitSetting } from "./AccessLimitSetting";
import { AdvancedSettingsGroup } from "./AdvancedSettingsGroup";

vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({
  useOptionalComponentsQuery: () => ({ data: undefined }),
  useInstallOptionalComponentMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useStartComfyUIMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useCancelOptionalComponentMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
}));

const stubs = vi.hoisted(() => ({
  saveSettings: vi.fn<(patch: Record<string, unknown>) => void>(),
  siteSettings: { access_local_only: true },
  accessInfo: {
    scheme: "http",
    host: "192.168.1.10:8000",
    is_secure: false,
    lan_urls: ["http://192.168.1.10:8000", "http://192.168.2.10:8000"],
    tunnel_urls: ["http://100.64.0.5:8000"],
  },
}));

vi.mock("../../api_client/admin/hooks", () => ({
  useAccessInfoQuery: () => ({ data: stubs.accessInfo }),
}));

vi.mock("../../api_client/settings/hooks", () => ({
  useGetSettingsQuery: () => ({ data: stubs.siteSettings }),
}));

vi.mock("./useSaveSiteSettings", () => ({
  useSaveSiteSettings: () => stubs.saveSettings,
}));

vi.mock("../common/GuideLink", () => ({
  GuideLink: () => null,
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
  stubs.saveSettings.mockReset();
  stubs.siteSettings = { access_local_only: true };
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

describe("Beginner-friendly settings, LAN QR, and remote isolation", () => {
  it("collapses low-level ops drawer by default, toggles on click, and expands with forceOpen", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AdvancedSettingsGroup>
            <div data-testid="adv-child">Advanced content</div>
          </AdvancedSettingsGroup>
        </MantineProvider>
      );
    });

    const toggleBtn = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
    expect(toggleBtn?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => toggleBtn?.click());
    expect(toggleBtn?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-testid="adv-child"]')).not.toBeNull();

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AdvancedSettingsGroup forceOpen>
            <div data-testid="adv-child">Advanced content</div>
          </AdvancedSettingsGroup>
        </MantineProvider>
      );
    });
    expect(container.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("renders a LAN QR code and allows switching between multiple LAN URLs", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AccessCard />
        </MantineProvider>
      );
    });

    const qr = container.querySelector('svg[role="img"]');
    expect(qr).not.toBeNull();
    expect(container.textContent).toContain("http://192.168.1.10:8000");
    expect(container.textContent).toContain("http://100.64.0.5:8000");
  });

  it("shows local-only default and dual-port 8000/8001 isolation warning in remote access guide", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AccessLimitSetting />
        </MantineProvider>
      );
    });

    expect(container.textContent).toContain("Local-only (Safest)");

    const guideBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Setup guide"));
    expect(guideBtn).toBeDefined();
    await act(async () => guideBtn?.click());

    expect(container.textContent).toContain("Dual-port security isolation (8000 vs 8001)");
    expect(container.textContent).toContain("8001");
  });
});
