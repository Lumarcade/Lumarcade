import type { ImportJob } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";
import type { QueueState } from "../upload/uploadQueueState";
import { FooterMenu } from "./FooterMenu";

const stubs = vi.hoisted(() => ({
  logout: vi.fn<() => void>(),
  navigate: vi.fn<(options: { to: string }) => void>(),
  queue: { items: [], run: "idle" } as QueueState,
  openImports: [] as ImportJob[],
  canQuit: false,
  requestQuit: vi.fn<() => void>(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, onClick }: { children: React.ReactNode; onClick?: (e: React.MouseEvent) => void }) => (
    <a href="/" onClick={onClick}>
      {children}
    </a>
  ),
  useLocation: () => ({ pathname: "/" }),
  useNavigate: () => stubs.navigate,
}));
vi.mock("../desktopapp/useQuitDesktopApp", () => ({
  useQuitDesktopApp: () => ({
    canQuit: stubs.canQuit,
    requestQuit: stubs.requestQuit,
    modalProps: { opened: false, onClose: () => {}, onConfirm: () => {}, quitting: false, reason: "working" },
  }),
}));
vi.mock("../../api_client/auth", () => ({ useLogoutMutation: () => ({ mutate: stubs.logout }) }));
vi.mock("../../api_client/user/hooks/useCurrentUserSelfDetailsQuery", () => ({
  useCurrentUserSelfDetailsQuery: () => ({ data: { username: "admin", is_superuser: false } }),
}));
vi.mock("../../hooks/useAuth", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("../demo/useDemoSite", () => ({ useDemoSite: () => null }));
vi.mock("../upload/uploadQueueStore", async importOriginal => ({
  ...(await importOriginal<typeof import("../upload/uploadQueueStore")>()),
  uploadQueueStore: { get: () => stubs.queue, dispatch: () => {}, subscribe: () => () => {} },
}));
vi.mock("../upload/UploadContext", async importOriginal => ({
  ...(await importOriginal<typeof import("../upload/UploadContext")>()),
  useOptionalUploadProcessing: () => ({ openImports: stubs.openImports }),
}));

const queue = (isUploading: boolean): QueueState => ({
  items: [{ id: "a", file: new File([], "a.jpg"), status: isUploading ? "uploading" : "done", progress: 0 }],
  run: isUploading ? "uploading" : "idle",
});

let root: Root;
let container: HTMLDivElement;

const renderMenu = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        {/* env="test" renders the menu and the dialog inline and without transitions. */}
        <MantineProvider env="test">
          <FooterMenu />
        </MantineProvider>
      </QueryClientProvider>
    );
  });
};

const openMenu = async () => {
  await renderMenu();
  await act(async () =>
    defined(container.querySelector<HTMLButtonElement>('button[aria-label="Account menu"]')).click()
  );
};

const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes(label));

const logOutFromMenu = async () => {
  await openMenu();
  await act(async () => defined(menuItem("Log out")).click());
};

beforeAll(async () => {
  // The account sheet's segmented control measures itself.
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
  vi.clearAllMocks();
  stubs.openImports = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("FooterMenu log out", () => {
  it("logs out at once when no upload runs", async () => {
    stubs.queue = queue(false);
    await logOutFromMenu();
    expect(stubs.logout).toHaveBeenCalledTimes(1);
  });

  it("asks first while an upload runs", async () => {
    stubs.queue = queue(true);
    await logOutFromMenu();
    expect(stubs.logout).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Log out while uploading?");
  });
});

describe("FooterMenu in the desktop program", () => {
  it.each([true, false])("offers Quit LibrePhotos only there (%s)", async canQuit => {
    stubs.queue = queue(false);
    stubs.canQuit = canQuit;
    await openMenu();
    const quit = menuItem("Quit LibrePhotos");
    expect(quit !== undefined).toBe(canQuit);
    await act(async () => quit?.click());
    expect(stubs.requestQuit).toHaveBeenCalledTimes(canQuit ? 1 : 0);
    stubs.canQuit = false;
  });
});

describe("FooterMenu upload imports (#2739)", () => {
  it("shows the uploads the server is still importing at the top of the menu", async () => {
    stubs.queue = queue(false);
    stubs.openImports = [
      {
        id: 3,
        job_id: "j1",
        queued_at: "2026-10-22T10:00:00Z",
        started_at: null,
        finished_at: null,
        finished: false,
        failed: false,
        cancelled: false,
        job_type: 20,
        job_type_str: "Import Uploads",
        started_by: { id: 1, username: "admin", first_name: "", last_name: "" },
        progress_current: 3,
        progress_target: 8,
        result: { stages: {} },
      },
    ];
    await openMenu();
    expect(document.querySelector('[data-testid="import-job-section"]')?.textContent).toContain("3 / 8 ready");
  });
});

describe("FooterMenu Videos double-tap shortcut", () => {
  it("navigates to /videos on single tap and /photos on double tap", async () => {
    vi.useFakeTimers();
    try {
      await renderMenu();
      const videosTab = [...container.querySelectorAll<HTMLElement>("a")].find(el =>
        el.textContent?.includes("Videos")
      );
      expect(videosTab).toBeDefined();

      await act(async () => {
        videosTab?.click();
      });
      expect(stubs.navigate).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(450);
      });
      expect(stubs.navigate).toHaveBeenCalledTimes(1);
      expect(stubs.navigate).toHaveBeenLastCalledWith({ to: "/videos" });

      stubs.navigate.mockClear();
      await act(async () => {
        videosTab?.click();
        vi.advanceTimersByTime(100);
        videosTab?.click();
      });
      expect(stubs.navigate).toHaveBeenCalledTimes(1);
      expect(stubs.navigate).toHaveBeenLastCalledWith({ to: "/photos" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders a visible Reels tab and cancels delayed /videos navigation when tapping another tab or Account", async () => {
    vi.useFakeTimers();
    try {
      await renderMenu();
      const tabs = [...container.querySelectorAll<HTMLElement>("a")];
      const videosTab = tabs.find(el => el.textContent?.includes("Videos"));
      const reelsTab = tabs.find(el => el.textContent?.includes("Reels"));
      const photosTab = tabs.find(el => el.textContent?.includes("Photos"));
      const accountBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Account menu"]');

      expect(reelsTab).toBeDefined();
      expect(photosTab).toBeDefined();
      expect(accountBtn).not.toBeNull();

      await act(async () => {
        videosTab?.click();
        vi.advanceTimersByTime(100);
        reelsTab?.click();
        vi.advanceTimersByTime(450);
      });
      expect(stubs.navigate).not.toHaveBeenCalledWith({ to: "/videos" });

      await act(async () => {
        videosTab?.click();
        vi.advanceTimersByTime(100);
        accountBtn?.click();
        vi.advanceTimersByTime(450);
      });
      expect(stubs.navigate).not.toHaveBeenCalledWith({ to: "/videos" });
    } finally {
      vi.useRealTimers();
    }
  });
});
