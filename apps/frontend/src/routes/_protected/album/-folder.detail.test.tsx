import { MantineProvider } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SHOW_EMPTY_FOLDERS_STORAGE_KEY } from "../../../components/album/useShowEmptyFolders";
import i18n from "../../../i18n";

const stubs = vi.hoisted(() => ({
  component: undefined as React.ComponentType | undefined,
  routeId: encodeURIComponent("X:\\1photo&video"),
  currentPath: "X:\\1photo&video",
  parentPath: "X:\\" as string | null,
  libraryRoots: ["X:\\"],
  dateAlbumsArgs: [] as unknown[],
  dayPagesArgs: [] as unknown[],
  subfoldersArgs: [] as unknown[],
  subfolders: [] as Array<{ name: string; path: string; photo_count: number; modified: number }>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options?: { component?: React.ComponentType }) => {
    stubs.component = options?.component;
    return { useParams: () => ({ id: stubs.routeId }) };
  },
  Link: ({ children, to, params, ...rest }: { children?: React.ReactNode; to?: string; params?: { id?: string } }) => (
    <a data-to={to} data-id={params?.id} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("../../../api_client/albums/hooks", () => ({
  useFetchDateAlbumsQuery: (args: unknown) => {
    stubs.dateAlbumsArgs.push(args);
    return { data: [], isLoading: false };
  },
  useDateAlbumDayPages: (args: unknown) => {
    stubs.dayPagesArgs.push(args);
    return () => {};
  },
  useFetchFolderSubfoldersQuery: (path?: string, opts?: unknown) => {
    stubs.subfoldersArgs.push({ path, opts });
    return {
      data: {
        current_path: stubs.currentPath,
        parent_path: stubs.parentPath,
        library_roots: stubs.libraryRoots,
        results: stubs.subfolders,
      },
    };
  },
}));

vi.mock("../../../components/photolist/albumView", () => ({
  useAlbumView: () => ({ order: "newest", mediaType: "all" }),
}));

vi.mock("../../../components/photolist/photoSearch", () => ({
  validatePhotoSearch: (s: unknown) => s,
}));

vi.mock("../../../components/photolist/useGroupedPhotos", () => ({
  useGroupedPhotos: () => ({ groups: [], photosFlat: [] }),
}));

// Mirrors real DefaultHeader.belowHeader: additionalSubHeader is dropped when idx2hash is empty;
// banner and headerActions always render when not selecting.
vi.mock("../../../components/photolist/PhotoListView", () => ({
  PhotoListView: ({
    additionalSubHeader,
    banner,
    headerActions,
    emptyStateConfig,
    idx2hash,
  }: {
    additionalSubHeader?: React.ReactNode;
    banner?: React.ReactNode;
    headerActions?: React.ReactNode;
    emptyStateConfig?: { title: string; description?: string };
    idx2hash?: unknown[];
  }) => (
    <div>
      {headerActions}
      {banner}
      {(idx2hash?.length ?? 0) > 0 ? additionalSubHeader : null}
      {emptyStateConfig && <div data-testid="empty-config">{emptyStateConfig.title}</div>}
    </div>
  ),
}));

vi.mock("../../../components/album/PendingFolderStrip", () => ({
  PendingFolderStrip: ({ folderPath }: { folderPath: string }) => <div data-testid="pending-strip">{folderPath}</div>,
}));

vi.mock("../../../components/album/FolderActionsMenu", () => ({
  FolderActionsMenu: () => null,
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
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

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  window.localStorage.clear();
  stubs.routeId = encodeURIComponent("X:\\1photo&video");
  stubs.currentPath = "X:\\1photo&video";
  stubs.parentPath = "X:\\";
  stubs.libraryRoots = ["X:\\"];
  stubs.dateAlbumsArgs = [];
  stubs.dayPagesArgs = [];
  stubs.subfoldersArgs = [];
  stubs.subfolders = [];
});

async function renderDetail() {
  await import("./folder.$id");
  const FolderDetail = stubs.component;
  if (!FolderDetail) throw new Error("missing FolderDetail");

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <MantineProvider>
        <FolderDetail />
      </MantineProvider>
    );
  });
}

describe("FolderDetail Explorer 1A", () => {
  it("renders breadcrumbs, full path, clickable subfolders, and pending strip even with 0 direct photos", async () => {
    stubs.subfolders = Array.from({ length: 8 }, (_, idx) => ({
      name: `Sub_${idx}`,
      path: `X:\\1photo&video\\Sub_${idx}`,
      photo_count: idx + 1,
      modified: 0,
    }));

    await renderDetail();

    expect(stubs.dateAlbumsArgs[0]).toMatchObject({ folder: "X:\\1photo&video", directOnly: true });
    expect(stubs.dayPagesArgs[0]).toMatchObject({ folder: "X:\\1photo&video", directOnly: true });
    expect(stubs.subfoldersArgs[0]).toMatchObject({
      path: "X:\\1photo&video",
      opts: { includeEmpty: false },
    });

    expect(container.querySelector('[data-testid="folder-breadcrumbs"]')?.textContent).toContain("X:\\");
    expect(container.querySelector('[data-testid="folder-breadcrumbs"]')?.textContent).toContain("1photo&video");
    expect(container.querySelector('[data-testid="folder-full-path"]')?.textContent).toBe("X:\\1photo&video");
    expect(container.querySelector('[data-testid="pending-strip"]')?.textContent).toBe("X:\\1photo&video");
    expect(container.querySelector('[data-testid="empty-config"]')?.textContent).toBe(
      "This folder contains subfolders only"
    );
    const grid = container.querySelector('[data-testid="folder-subfolders-grid"]');
    expect(grid?.textContent).toContain("Sub_0");
    expect(grid?.textContent).toContain("Sub_7");
    const subLink = grid?.querySelector("a");
    expect(subLink?.getAttribute("data-id")).toBe(encodeURIComponent("X:\\1photo&video\\Sub_0"));
  });

  it("decodes special characters (&, #, +, spaces, CJK) without truncation", async () => {
    const special = "X:\\1photo&video\\旅行 #1+";
    stubs.routeId = encodeURIComponent(special);
    stubs.currentPath = special;
    stubs.parentPath = "X:\\1photo&video";
    stubs.subfolders = [];

    await renderDetail();

    expect(stubs.dateAlbumsArgs[0]).toMatchObject({ folder: special, directOnly: true });
    expect(stubs.subfoldersArgs[0]).toMatchObject({ path: special, opts: { includeEmpty: false } });
    expect(container.querySelector('[data-testid="folder-full-path"]')?.textContent).toBe(special);
    expect(container.querySelector('[data-testid="folder-breadcrumbs"]')?.textContent).toContain("旅行 #1+");
  });

  it("toggles show-empty-folders switch and persists to localStorage", async () => {
    await renderDetail();

    expect(stubs.subfoldersArgs.at(-1)).toMatchObject({ opts: { includeEmpty: false } });
    const toggle = container.querySelector<HTMLInputElement>('[data-testid="toggle-show-empty-folders"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.checked).toBe(false);

    await act(async () => {
      toggle?.click();
    });

    expect(stubs.subfoldersArgs.at(-1)).toMatchObject({ opts: { includeEmpty: true } });
    expect(window.localStorage.getItem(SHOW_EMPTY_FOLDERS_STORAGE_KEY)).toBe("true");
  });
});
