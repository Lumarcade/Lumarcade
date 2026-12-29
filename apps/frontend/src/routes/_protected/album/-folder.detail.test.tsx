import { MantineProvider } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../../i18n";

const stubs = vi.hoisted(() => ({
  component: undefined as React.ComponentType | undefined,
  dateAlbumsArgs: [] as unknown[],
  dayPagesArgs: [] as unknown[],
  subfoldersArgs: [] as unknown[],
  subfolders: [] as Array<{ name: string; path: string; photo_count: number; modified: number }>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options?: { component?: React.ComponentType }) => {
    stubs.component = options?.component;
    return { useParams: () => ({ id: encodeURIComponent("D:\\Photos\\2025") }) };
  },
  Link: ({ children, ...rest }: { children?: React.ReactNode }) => <a {...rest}>{children}</a>,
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
        current_path: "D:\\Photos\\2025",
        parent_path: "D:\\Photos",
        library_roots: ["D:\\Photos"],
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

vi.mock("../../../components/photolist/PhotoListView", () => ({
  PhotoListView: ({
    additionalSubHeader,
    emptyStateConfig,
  }: {
    additionalSubHeader?: React.ReactNode;
    emptyStateConfig?: { title: string; description?: string };
  }) => (
    <div>
      {additionalSubHeader}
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
  stubs.dateAlbumsArgs = [];
  stubs.dayPagesArgs = [];
  stubs.subfoldersArgs = [];
  stubs.subfolders = [];
});

describe("FolderDetail Explorer 1A", () => {
  it("renders breadcrumbs, full path, all subfolders without 6-item cap, and requests directOnly + includeEmpty", async () => {
    stubs.subfolders = Array.from({ length: 8 }, (_, idx) => ({
      name: `Sub_${idx}`,
      path: `D:\\Photos\\2025\\Sub_${idx}`,
      photo_count: idx === 0 ? 0 : idx,
      modified: 0,
    }));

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

    expect(stubs.dateAlbumsArgs[0]).toMatchObject({ folder: "D:\\Photos\\2025", directOnly: true });
    expect(stubs.dayPagesArgs[0]).toMatchObject({ folder: "D:\\Photos\\2025", directOnly: true });
    expect(stubs.subfoldersArgs[0]).toMatchObject({
      path: "D:\\Photos\\2025",
      opts: { includeEmpty: true },
    });

    expect(container.querySelector('[data-testid="folder-breadcrumbs"]')?.textContent).toContain("D:\\Photos");
    expect(container.querySelector('[data-testid="folder-full-path"]')?.textContent).toBe("D:\\Photos\\2025");
    expect(container.querySelector('[data-testid="pending-strip"]')?.textContent).toBe("D:\\Photos\\2025");
    const grid = container.querySelector('[data-testid="folder-subfolders-grid"]');
    expect(grid?.textContent).toContain("Sub_0");
    expect(grid?.textContent).toContain("Sub_7");
  });
});
