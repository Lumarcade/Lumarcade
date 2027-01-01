import { MantineProvider } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HubCategoriesSection } from "../../../components/album/HubCategoriesSection";
import { HubCleanupSection } from "../../../components/album/HubCleanupSection";
import { HubPlacesSection } from "../../../components/album/HubPlacesSection";
import { setUpMantineDom } from "../../../components/modals/confirmModal.test-utils";
import i18n from "../../../i18n";
import { Route } from "./index";

const stubs = vi.hoisted(() => ({
  door: false,
  userAlbums: [] as Array<{ id: number; title: string; photo_count: number; cover_photo?: { image_hash: string } }>,
  folders: [] as Array<{
    path: string;
    name: string;
    photo_count: number;
    cover_photo?: { image_hash: string; video?: boolean } | null;
  }>,
  totalPhotos: 0,
  recentResults: [] as Array<{ id: string; type?: string }>,
  favoriteGroups: [] as Array<{
    numberOfItems: number;
    items: Array<{ id: string; type?: string; isTemp?: boolean }>;
  }>,
  places: [] as Array<{
    id: number;
    title: string;
    photo_count: number;
    cover_photos: Array<{ image_hash: string; video?: boolean }>;
  }>,
  things: [] as Array<{ id: number; title: string; cover_photos: Array<{ image_hash: string; video?: boolean }> }>,
  tags: [] as Array<{ id: number; name: string; cover_photos: Array<{ image_hash: string; video?: boolean }> }>,
  events: [] as Array<{ id: number; title: string; photos?: { image_hash: string; video?: boolean } | null }>,
  aigcTotal: 0,
  nsfwTotal: 0,
  trashCount: 0,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: { component: React.ComponentType }) => ({
    options: opts,
  }),
  Link: ({
    children,
    to,
    search,
    className,
    "aria-label": ariaLabel,
    "data-testid": testId,
  }: {
    children?: React.ReactNode;
    to: string;
    search?: Record<string, string>;
    className?: string;
    "aria-label"?: string;
    "data-testid"?: string;
  }) => (
    <a
      href={search ? `${to}?${new URLSearchParams(search)}` : to}
      className={className}
      aria-label={ariaLabel}
      data-testid={testId}
    >
      {children}
    </a>
  ),
}));

vi.mock("../../../util/privateDoor", () => ({
  isPrivateDoor: () => stubs.door,
  privateAlbumUrl: () => null,
}));

vi.mock("../../../components/Tile", () => ({
  Tile: ({ image_hash, className }: { image_hash: string; className?: string }) => (
    <img data-testid={`tile-${image_hash}`} className={className} src={`/media/${image_hash}`} alt="" />
  ),
}));

vi.mock("../../../components/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("../../../components/PageBody", () => ({
  PageBody: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../../components/album/HubDeferredSection", () => ({
  HubDeferredSection: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../../components/album/HubPeopleSection", () => ({
  HubPeopleSection: () => <div data-testid="mock-people-section" />,
}));

vi.mock("../../../components/album/PlacesMapCard", () => ({
  PlacesMapCard: () => <div data-testid="mock-places-map-card" />,
}));

vi.mock("../../../components/album/NewAlbumButton", () => ({
  NewAlbumButton: () => <button data-testid="mock-new-album-btn">New album</button>,
}));

vi.mock("../../../components/album/UserAlbumCard", () => ({
  UserAlbumCard: ({ album }: { album: { id: number; title: string } }) => (
    <div data-testid={`user-album-${album.id}`}>{album.title}</div>
  ),
}));

vi.mock("../../../components/album/UserAlbumModals", () => ({
  RenameUserAlbumModal: () => null,
  DeleteUserAlbumModal: () => null,
}));

vi.mock("../../../components/album/useUserAlbumDialogs", () => ({
  useUserAlbumDialogs: () => ({
    album: { id: "", title: "" },
    rename: { opened: false, open: vi.fn<() => void>(), close: vi.fn<() => void>() },
    share: { opened: false, open: vi.fn<() => void>(), close: vi.fn<() => void>() },
    remove: { opened: false, open: vi.fn<() => void>(), close: vi.fn<() => void>() },
  }),
}));

vi.mock("../../../components/sharing/ModalAlbumShare", () => ({
  ModalAlbumShare: () => null,
}));

vi.mock("../../../components/common/CollectionCard", () => ({
  CollectionCard: ({ title }: { title: string }) => <div data-testid={`place-card-${title}`}>{title}</div>,
}));

vi.mock("../../../components/common/useListFailure", () => ({
  useListFailure: () => null,
}));

vi.mock("../../../api_client/albums/hooks", () => ({
  useFetchUserAlbumsQuery: () => ({ data: stubs.userAlbums, isLoading: false }),
  useFolderCoverQuery: () => ({
    data: { results: stubs.folders, count: stubs.folders.length, next: null },
    isLoading: false,
  }),
  useFetchDateAlbumsQuery: () => ({ data: stubs.favoriteGroups, isLoading: false }),
  useFetchPlacesAlbumsQuery: () => ({ data: stubs.places, isLoading: false }),
  useFetchThingsAlbumsQuery: () => ({ data: stubs.things, isLoading: false }),
  useFetchAutoAlbumsQuery: () => ({ data: stubs.events, isLoading: false }),
}));

vi.mock("../../../api_client/tags/hooks", () => ({
  useFetchTagsQuery: () => ({ data: stubs.tags, isLoading: false }),
}));

vi.mock("../../../api_client/photos/hooks/useFetchRecentlyAddedPhotosQuery", () => ({
  useFetchRecentlyAddedPhotosQuery: () => ({
    data: { results: stubs.recentResults, date: null },
    isLoading: false,
  }),
}));

vi.mock("../../../api_client/photos/hooks/useTrashCountQuery", () => ({
  useTrashCountQuery: () => ({ data: stubs.trashCount, isLoading: false }),
}));

vi.mock("../../../api_client/stats/hooks", () => ({
  useFetchCountStatsQuery: () => ({
    data: { num_photos: stubs.totalPhotos },
    isLoading: false,
  }),
}));

vi.mock("../../../api_client/review", () => ({
  useAigcReviewQuery: () => ({ data: { total: stubs.aigcTotal, items: [] }, isLoading: false }),
  useNsfwReviewQuery: () => ({ data: { total: stubs.nsfwTotal, items: [] }, isLoading: false }),
}));

vi.mock("../../../api_client/integrity/hooks", () => ({
  useOcrDrawer: () => ({ data: { items: [], has_more: false }, isFetching: false, isError: false }),
  fetchCleanupPool: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../../api_client/photos/hooks", () => ({
  useMarkPhotosDeletedMutation: () => ({ mutateAsync: vi.fn<() => Promise<void>>() }),
}));

vi.mock("../../../api_client/vault/hooks", () => ({
  useVaultStatusQuery: () => ({ data: { has_passphrase: false }, isPending: false, isError: false }),
}));

vi.mock("../../../components/vault/MoveToVaultModal", () => ({
  MoveToVaultModal: () => null,
}));

vi.mock("../../../components/lightbox", () => ({
  Lightbox: () => null,
}));

const AlbumExplore = Route.options.component;
if (!AlbumExplore) throw new Error("Missing AlbumExplore component");

let container: HTMLDivElement;
let root: Root | undefined;

beforeAll(async () => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("zh_Hans");
});

beforeEach(() => {
  stubs.door = false;
  stubs.userAlbums = [];
  stubs.folders = [];
  stubs.totalPhotos = 0;
  stubs.recentResults = [];
  stubs.favoriteGroups = [];
  stubs.places = [];
  stubs.things = [];
  stubs.tags = [];
  stubs.events = [];
  stubs.aigcTotal = 0;
  stubs.nsfwTotal = 0;
  stubs.trashCount = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    const current = root;
    root = undefined;
    await act(async () => {
      current.unmount();
    });
  }
  container.remove();
});

describe("AlbumExplore hub layout", () => {
  it("renders compact 16:10 frequent cards with covers when present and icons when empty", async () => {
    stubs.totalPhotos = 42;
    stubs.recentResults = [{ id: "all-hash", type: "photo" }];
    stubs.favoriteGroups = [{ numberOfItems: 5, items: [{ id: "fav-hash", type: "photo" }] }];
    stubs.folders = [{ path: "/p", name: "Trips", photo_count: 10, cover_photo: null }];

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AlbumExplore />
        </MantineProvider>
      );
    });

    const allCard = container.querySelector('[data-testid="hub-frequent-all"]');
    const favCard = container.querySelector('[data-testid="hub-frequent-favorites"]');
    const folderCard = container.querySelector('[data-testid="hub-frequent-folders"]');

    expect(allCard?.textContent).toContain("42 个项目");
    expect(allCard?.querySelector('[data-testid="tile-all-hash"]')).not.toBeNull();
    expect(favCard?.textContent).toContain("5 个项目");
    expect(favCard?.querySelector('[data-testid="tile-fav-hash"]')).not.toBeNull();
    expect(folderCard?.textContent).toContain("1");
    expect(folderCard?.querySelector("svg")).not.toBeNull();
  });

  it("collapses empty My Albums and empty Places to single-row compact bars without the world map", async () => {
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <AlbumExplore />
        </MantineProvider>
      );
    });

    expect(container.querySelector('[data-testid="hub-my-albums-empty"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-new-album-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hub-places-empty-entry"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-places-map-card"]')).toBeNull();

    stubs.places = [{ id: 1, title: "Shanghai", photo_count: 3, cover_photos: [{ image_hash: "p1" }] }];
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <HubPlacesSection limit={12} />
        </MantineProvider>
      );
    });
    expect(container.querySelector('[data-testid="hub-places-empty-entry"]')).toBeNull();
    expect(container.querySelector('[data-testid="mock-places-map-card"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="place-card-Shanghai"]')).not.toBeNull();
  });

  it("separates equal-height category/review tiles and smart discovery row with pending badges", async () => {
    stubs.aigcTotal = 7;
    stubs.nsfwTotal = 2;
    stubs.things = [{ id: 1, title: "Dog", cover_photos: [{ image_hash: "t1" }] }];

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <HubCategoriesSection />
        </MantineProvider>
      );
    });

    const catGrid = container.querySelector('[data-testid="hub-categories-grid"]');
    const smartGrid = container.querySelector('[data-testid="hub-smart-discovery-grid"]');
    expect(catGrid?.children.length).toBe(8);
    expect(smartGrid?.children.length).toBe(3);
    expect(container.querySelector('[data-testid="hub-tile-aigc-badge"]')?.textContent).toBe("7");
    expect(container.querySelector('[data-testid="hub-tile-nsfw-badge"]')?.textContent).toBe("2");
    expect(container.querySelector('[data-testid="tile-t1"]')).not.toBeNull();
  });

  it("renders 6 uniform cleanup tiles with icons and enforces 8001 private door isolation", async () => {
    stubs.trashCount = 4;
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <HubCleanupSection />
        </MantineProvider>
      );
    });

    const cleanupGrid = container.querySelector('[data-testid="hub-cleanup-grid"]');
    expect(cleanupGrid?.children.length).toBe(6);
    expect(container.querySelector('[data-testid="hub-cleanup-swipe"] svg')).not.toBeNull();
    expect(container.querySelector('[data-testid="hub-cleanup-blurry"] svg')).not.toBeNull();
    expect(container.querySelector('[data-testid="hub-cleanup-deleted-badge"]')?.textContent).toBe("4");

    stubs.door = true;
    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <>
            <HubCategoriesSection />
            <HubCleanupSection />
          </>
        </MantineProvider>
      );
    });

    expect(container.querySelector('[data-testid="hub-tile-hidden"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-tile-ocr"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-tile-aigc"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-tile-nsfw"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-cleanup-swipe"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-cleanup-blurry"]')).toBeNull();
    expect(container.querySelector('[data-testid="hub-cleanup-deleted"]')).not.toBeNull();
    for (const [id, href] of Object.entries({
      "hub-private-ocr": "/vault?tool=ocr",
      "hub-private-review": "/vault?tool=review",
      "hub-private-duplicates": "/vault?tool=duplicates",
      "hub-private-swipe": "/vault?tool=swipe",
      "hub-private-watermark": "/vault",
      "hub-private-restore": "/vault",
    })) {
      expect(container.querySelector(`[data-testid="${id}"]`)?.getAttribute("href")).toBe(href);
    }
  });
});
