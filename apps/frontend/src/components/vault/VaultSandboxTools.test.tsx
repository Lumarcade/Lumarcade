import type { VaultItem } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { PrivateDoorCovered } from "../privacy/PrivateDoorGuard";
import { VaultBrowser } from "./VaultBrowser";
import { VaultDuplicatesModal } from "./VaultDuplicatesModal";
import { VaultOcrModal } from "./VaultOcrModal";
import { VaultReviewModal } from "./VaultReviewModal";
import { VaultSwipeCleanupModal } from "./VaultSwipeCleanupModal";
import { VaultToolbar } from "./VaultToolbar";
import { VaultViewer } from "./VaultViewer";

const makeItem = (id: number, mediaType: "photo" | "video" = "photo"): VaultItem => ({
  id,
  album_id: null,
  name: `secret-${id}.${mediaType === "video" ? "mp4" : "jpg"}`,
  media_type: mediaType,
  size: 1024 * id,
  created_at: "2026-12-01T10:00:00Z",
  trashed_at: null,
  has_library_photo: false,
  has_thumb: true,
  thumb_url: `/api/vault/items/${id}/thumb/?sig=t-${id}`,
  file_url: `/api/vault/items/${id}/file/?sig=f-${id}`,
});

const noop = () => {};
const noopAsync = async () => {};

const mocks = vi.hoisted(() => ({
  resolveDupMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  trashMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  moveOutMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  purgeMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  scanOcrMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  scanReviewMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  actionReviewMutate: vi.fn<(args: unknown, opts?: unknown) => void>(),
  duplicatesState: null as null | {
    data: {
      groups: unknown[];
      total_groups: number;
      total_reclaimable_size: number;
      scanning?: boolean;
      scanned_count?: number;
      total_candidates?: number;
    };
    isPending: boolean;
    isError?: boolean;
  },
}));

vi.mock("../../api_client/user/hooks", () => ({
  useCurrentUserSelfDetailsQuery: () => ({ data: { slideshow_interval: 5 } }),
}));

vi.mock("./VaultUploadModal", () => ({
  VaultUploadModal: () => null,
}));

vi.mock("./VaultSelectionBar", () => ({
  NewVaultAlbumModal: () => null,
  VaultPassphraseModal: () => null,
  VaultSelectionBar: () => null,
}));

vi.mock("../../api_client/vault/hooks", () => ({
  useVaultAlbumsQuery: () => ({ data: [], isPending: false }),
  useVaultThumbStatusQuery: () => ({ data: { pending: 0 } }),
  useVaultNamesQuery: () => ({ data: { count: 2, results: [] }, isPending: false }),
  usePullVaultItemMutation: () => ({ mutate: noop, isPending: false }),
  useVaultItemsQuery: () => ({ data: [makeItem(1), makeItem(2)], isPending: false }),
  useVaultItemsInfiniteQuery: () => ({
    data: {
      pages: [
        {
          count: 2,
          next: null,
          previous: null,
          page: 1,
          page_size: 200,
          num_pages: 1,
          results: [makeItem(1), makeItem(2)],
        },
      ],
    },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: noopAsync,
    refetch: noopAsync,
  }),
  useVaultTrashedItemsQuery: () => ({ data: [], isPending: false }),
  useVaultTrashedItemsInfiniteQuery: () => ({
    data: { pages: [{ count: 0, next: null, previous: null, page: 1, page_size: 200, num_pages: 1, results: [] }] },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: noopAsync,
    refetch: noopAsync,
  }),
  useVaultRoamQuery: () => ({ data: [], isPending: false, isError: false, isFetching: false, refetch: noopAsync }),
  useCreateVaultAlbumMutation: () => ({ mutate: noop, isPending: false }),
  useTrashVaultItemsMutation: () => ({ mutate: mocks.trashMutate, isPending: false }),
  useMoveOutVaultItemsMutation: () => ({ mutate: mocks.moveOutMutate, isPending: false }),
  usePurgeVaultItemsMutation: () => ({ mutate: mocks.purgeMutate, isPending: false }),
  useDeleteVaultAlbumMutation: () => ({ mutate: noop, isPending: false }),
  useVaultDuplicatesQuery: () =>
    mocks.duplicatesState ?? {
      data: {
        groups: [
          {
            group_id: "exact:aaa",
            match_type: "exact",
            recommended_keep_id: 2,
            items: [makeItem(1), makeItem(2)],
            total_size: 3072,
            reclaimable_size: 1024,
          },
        ],
        total_groups: 1,
        total_reclaimable_size: 1024,
      },
      isPending: false,
      isError: false,
      refetch: noopAsync,
    },
  useResolveVaultDuplicatesMutation: () => ({ mutate: mocks.resolveDupMutate, isPending: false }),
  useVaultOcrQuery: () => ({
    data: {
      items: [{ item: makeItem(1), snippet: "SECRET INVOICE 42", scanned_at: "2026-12-01T10:00:00Z" }],
      total: 1,
      scanned_count: 1,
      unscanned_count: 1,
      has_more: false,
    },
    isPending: false,
  }),
  useScanVaultOcrMutation: () => ({ mutate: mocks.scanOcrMutate, isPending: false }),
  useVaultReviewQuery: () => ({
    data: {
      items: [
        {
          item: makeItem(1),
          aigc_score: 0.92,
          aigc_source: "c2pa",
          aigc_status: "pending",
          scanned_at: "2026-12-01T10:00:00Z",
        },
      ],
      total: 1,
      unscanned_count: 1,
      aigc_model_installed: false,
      has_more: false,
    },
    isPending: false,
  }),
  useScanVaultReviewMutation: () => ({ mutate: mocks.scanReviewMutate, isPending: false }),
  useActionVaultReviewMutation: () => ({ mutate: mocks.actionReviewMutate, isPending: false }),
  useStartVaultComfyUIMutation: () => ({ mutate: noop, isPending: false }),
  useStartVaultAIRestoreMutation: () => ({ mutate: noop, isPending: false, isError: false, error: null }),
  useVaultAIRestoreJobQuery: () => ({ data: undefined }),
}));

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let qc: QueryClient;

beforeAll(async () => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.duplicatesState = null;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container?.remove();
  container = undefined;
});

async function mount(node: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <QueryClientProvider client={qc}>
        <MantineProvider env="test">{node}</MantineProvider>
      </QueryClientProvider>
    );
  });
  return container;
}

describe("Vault 8001 sandbox tools & UX alignment", () => {
  it("supports zoom bar, original badge, and watermark/AI restore triggers on photos", async () => {
    const onWatermark = vi.fn<(item: VaultItem) => void>();
    const onAIRestore = vi.fn<(item: VaultItem) => void>();
    const view = await mount(
      <VaultViewer
        items={[makeItem(1, "photo")]}
        index={0}
        onClose={noop}
        onIndex={noop}
        onOpenWatermark={onWatermark}
        onOpenAIRestore={onAIRestore}
        deleting={false}
        playing={false}
        onPlayingChange={noop}
        secondsPerItem={5}
      />
    );

    expect(view.textContent).toContain("Original");
    expect(view.textContent).toContain("100%");
    await act(async () =>
      defined(view.querySelector('[aria-label="Zoom in"]')).dispatchEvent(new MouseEvent("click", { bubbles: true }))
    );
    expect(view.textContent).toContain("150%");

    const wmBtn = [...view.querySelectorAll("button")].find(b => b.textContent?.includes("Remove watermark"));
    await act(async () => defined(wmBtn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onWatermark).toHaveBeenCalledTimes(1);

    const aiBtn = [...view.querySelectorAll("button")].find(b => b.textContent?.includes("AI restore"));
    await act(async () => defined(aiBtn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onAIRestore).toHaveBeenCalledTimes(1);
  });

  it("supports video playback speed and mute toggle", async () => {
    const view = await mount(
      <VaultViewer
        items={[makeItem(2, "video")]}
        index={0}
        onClose={noop}
        onIndex={noop}
        deleting={false}
        playing={false}
        onPlayingChange={noop}
        secondsPerItem={5}
      />
    );

    const video = defined(view.querySelector("video")) as HTMLVideoElement;
    const speedBtn = [...view.querySelectorAll("button")].find(b => b.textContent === "1.5x");
    await act(async () => defined(speedBtn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(video.playbackRate).toBe(1.5);

    await act(async () =>
      defined(view.querySelector('[aria-label="Mute"]')).dispatchEvent(new MouseEvent("click", { bubbles: true }))
    );
    expect(video.muted).toBe(true);
  });

  it("renders filter, sort, density controls in VaultToolbar", async () => {
    const onToggleSortOrder = vi.fn<() => void>();
    const view = await mount(
      <VaultToolbar
        view="all"
        browseMode="grid"
        mediaFilter="all"
        sortBy="created_at"
        sortOrder="desc"
        density="normal"
        albums={[]}
        totalCount={2}
        trashCount={0}
        selectedAlbumTitle=""
        inTrash={false}
        roaming={false}
        canPlay
        deletingAlbum={false}
        onView={noop}
        onBrowseMode={noop}
        onMediaFilter={noop}
        onSortBy={noop}
        onToggleSortOrder={onToggleSortOrder}
        onDensity={noop}
        onOpenTool={noop}
        onNewAlbum={noop}
        onUpload={noop}
        onToggleRoam={noop}
        onPlay={noop}
        onDeleteAlbum={noop}
        onChangePassphrase={noop}
      />
    );

    expect(view.textContent).toContain("Private tools");
    await act(async () =>
      defined(view.querySelector('[aria-label="Descending"]')).dispatchEvent(new MouseEvent("click", { bubbles: true }))
    );
    expect(onToggleSortOrder).toHaveBeenCalledTimes(1);
  });

  it("resolves duplicate groups into private trash only", async () => {
    await mount(<VaultDuplicatesModal opened onClose={noop} grant="g-1" />);
    const btn = [...document.querySelectorAll("button")].find(b => b.textContent?.includes("Keep recommended"));
    await act(async () => defined(btn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(mocks.resolveDupMutate).toHaveBeenCalledWith({ trashIds: [1], keepId: 2 }, expect.any(Object));
  });

  it("supports swipe cleanup keyboard actions and undo", async () => {
    await mount(<VaultSwipeCleanupModal opened onClose={noop} grant="g-1" />);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    });
    expect(mocks.trashMutate).toHaveBeenCalledWith({ itemIds: [1], trashed: true });

    const undoBtn = [...document.querySelectorAll("button")].find(b => b.textContent?.includes("Undo last"));
    await act(async () => defined(undoBtn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(mocks.trashMutate).toHaveBeenCalledWith({ itemIds: [1], trashed: false });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    });
    expect(mocks.moveOutMutate).toHaveBeenCalledWith([1]);
  });

  it("triggers on-demand OCR and AIGC scans in private modals", async () => {
    await mount(<VaultOcrModal opened onClose={noop} grant="g-1" albumId={null} onOpenItem={noop} />);
    expect(document.body.textContent).toContain("SECRET INVOICE 42");
    const ocrScan = [...document.querySelectorAll("button")].find(b => b.textContent?.includes("Scan private text"));
    await act(async () => defined(ocrScan).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(mocks.scanOcrMutate).toHaveBeenCalledTimes(1);

    await act(async () => {
      root?.render(
        <QueryClientProvider client={qc}>
          <MantineProvider env="test">
            <VaultReviewModal opened onClose={noop} grant="g-1" albumId={null} />
          </MantineProvider>
        </QueryClientProvider>
      );
    });
    expect(document.body.textContent).toContain("92%");
    const revScan = [...document.querySelectorAll("button")].find(b => b.textContent?.includes("Scan locally"));
    await act(async () => defined(revScan).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(mocks.scanReviewMutate).toHaveBeenCalledTimes(1);
  });

  it("clears overlays immediately when PrivateDoorCovered activates", async () => {
    const view = await mount(
      <PrivateDoorCovered value={false}>
        <VaultBrowser grant="g-1" onLock={noop} />
      </PrivateDoorCovered>
    );
    const toolsBtn = [...view.querySelectorAll("button")].find(b => b.textContent?.includes("Private tools"));
    await act(async () => defined(toolsBtn).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const dupItem = [...document.querySelectorAll('[role="menuitem"]')].find(el =>
      el.textContent?.includes("Private duplicates")
    );
    await act(async () => defined(dupItem).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.body.textContent).toContain("Exact match");

    await act(async () => {
      root?.render(
        <QueryClientProvider client={qc}>
          <MantineProvider env="test">
            <PrivateDoorCovered value={true}>
              <VaultBrowser grant="g-1" onLock={noop} />
            </PrivateDoorCovered>
          </MantineProvider>
        </QueryClientProvider>
      );
    });
    expect(document.body.textContent).not.toContain("Exact match");
  });

  it("shows background scanning progress instead of empty state when duplicates snapshot is scanning", async () => {
    mocks.duplicatesState = {
      data: {
        groups: [],
        total_groups: 0,
        total_reclaimable_size: 0,
        scanning: true,
        scanned_count: 120,
        total_candidates: 500,
      },
      isPending: false,
      isError: false,
    };
    await mount(<VaultDuplicatesModal opened onClose={noop} grant="g-1" />);
    expect(document.body.textContent).toContain("Scanning private duplicates in the background");
    expect(document.body.textContent).toContain("120 of 500");
    expect(document.body.textContent).not.toContain("No duplicate items found");
  });
});
