import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { VaultBrowser } from "./VaultBrowser";

const stubs = vi.hoisted(() => ({
  replace: vi.fn((url: string) => window.history.replaceState(null, "", url)),
  trashEnabledCalls: [] as boolean[],
  fetchNextPage: vi.fn<() => Promise<void>>(async () => {}),
  allItemsPagesData: undefined as
    { pages: Array<{ count: number; next: string | null; page: number; results: Array<{ id: number }> }> } | undefined,
  allItemsHasNext: false,
  toolbarProps: null as null | {
    onView: (v: "all" | "trash" | number) => void;
    onBrowseMode: (m: "names" | "grid") => void;
    totalCount: number;
    trashCount?: number | null;
  },
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { replace: stubs.replace } }) }));
vi.mock("../../util/privateDoor", () => ({ isPrivateDoor: () => true }));
vi.mock("../../api_client/user/hooks", () => ({ useCurrentUserSelfDetailsQuery: () => ({}) }));
vi.mock("../../api_client/vault/hooks", () => {
  const query = () => ({ data: [], isPending: false, isError: false });
  const mutation = () => ({ mutate: vi.fn<() => void>(), isPending: false });
  return {
    useVaultAlbumsQuery: query,
    useVaultItemsQuery: query,
    useVaultItemsInfiniteQuery: (albumId: number | null) => ({
      data: albumId === null ? stubs.allItemsPagesData : undefined,
      isPending: false,
      isError: false,
      hasNextPage: albumId === null ? stubs.allItemsHasNext : false,
      isFetchingNextPage: false,
      fetchNextPage: stubs.fetchNextPage,
      refetch: vi.fn<() => Promise<void>>(async () => {}),
    }),
    useVaultNamesQuery: () => ({ data: { count: 0, results: [] }, isPending: false }),
    useVaultThumbStatusQuery: () => ({ data: { pending: 0 } }),
    useVaultTrashedItemsQuery: query,
    useVaultTrashedItemsInfiniteQuery: (_grant: string, enabled = true) => {
      stubs.trashEnabledCalls.push(enabled);
      return {
        data: undefined,
        isPending: false,
        isError: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage: stubs.fetchNextPage,
        refetch: vi.fn<() => Promise<void>>(async () => {}),
      };
    },
    useCreateVaultAlbumMutation: mutation,
    useDeleteVaultAlbumMutation: mutation,
    useMoveOutVaultItemsMutation: mutation,
    usePurgeVaultItemsMutation: mutation,
    useTrashVaultItemsMutation: mutation,
  };
});
vi.mock("./VaultToolbar", () => ({
  VaultToolbar: (props: {
    onView: (v: "all" | "trash" | number) => void;
    onBrowseMode: (m: "names" | "grid") => void;
    totalCount: number;
    trashCount?: number | null;
  }) => {
    stubs.toolbarProps = props;
    return null;
  },
}));
vi.mock("./VaultBrowserOverlays", () => ({
  mergeVaultPages: (pages: Array<{ results: Array<{ id: number }> }> | undefined) =>
    pages?.flatMap(page => page.results) ?? [],
  VaultGridList: () => null,
  VaultGridContent: ({
    itemList,
    activeTotal,
    hasNextPage,
    onLoadMore,
  }: {
    itemList: Array<{ id: number }>;
    activeTotal: number;
    hasNextPage: boolean;
    onLoadMore: () => void;
  }) => (
    <div data-testid="vault-pagination">
      <span>
        {itemList.length}/{activeTotal}
      </span>
      {hasNextPage ? (
        <button type="button" data-testid="vault-load-more" onClick={onLoadMore}>
          more
        </button>
      ) : null}
    </div>
  ),
  VaultPaginationFooter: () => null,
  VaultModals: () => null,
  VaultSelectionOverlay: () => null,
}));
vi.mock("./VaultNameLookupPanel", () => ({ VaultNameLookupPanel: () => null }));
vi.mock("./VaultRoamPanel", () => ({ VaultRoamPanel: () => null }));
vi.mock("./VaultSandboxOverlays", () => ({
  VaultSandboxOverlays: ({ activeTool }: { activeTool: string | null }) => (
    <div data-testid="active-tool">{activeTool}</div>
  ),
}));

let root: Root | undefined;
let container: HTMLDivElement;
beforeAll(() => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  stubs.replace.mockClear();
  stubs.trashEnabledCalls = [];
  stubs.fetchNextPage.mockClear();
  stubs.allItemsPagesData = undefined;
  stubs.allItemsHasNext = false;
  stubs.toolbarProps = null;
});
describe("VaultBrowser tool links", () => {
  it.each(["ocr", "review", "duplicates", "swipe"])("opens %s once and removes only tool", async tool => {
    window.history.replaceState(null, "", `/vault?keep=yes&tool=${tool}#section`);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider env="test">
            <VaultBrowser grant="grant" onLock={() => {}} />
          </MantineProvider>
        </QueryClientProvider>
      )
    );
    expect(container.querySelector('[data-testid="active-tool"]')?.textContent).toBe(tool);
    expect(stubs.replace).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?keep=yes");
    expect(window.location.hash).toBe("#section");
  });
  it("ignores unknown tools", async () => {
    window.history.replaceState(null, "", "/vault?tool=unknown");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider env="test">
            <VaultBrowser grant="grant" onLock={() => {}} />
          </MantineProvider>
        </QueryClientProvider>
      )
    );
    expect(container.querySelector('[data-testid="active-tool"]')?.textContent).toBe("");
    expect(stubs.replace).not.toHaveBeenCalled();
  });

  it("enables trash query only when viewing trash and loads next vault page", async () => {
    window.history.replaceState(null, "", "/vault");
    stubs.allItemsPagesData = {
      pages: [{ count: 250, next: "/api/vault/items/?page=2", page: 1, results: [{ id: 1 }, { id: 2 }] }],
    };
    stubs.allItemsHasNext = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider env="test">
            <VaultBrowser grant="grant" onLock={() => {}} />
          </MantineProvider>
        </QueryClientProvider>
      )
    );

    expect(stubs.trashEnabledCalls.every(v => v === false)).toBe(true);
    expect(stubs.toolbarProps?.trashCount).toBeNull();

    await act(async () => {
      stubs.toolbarProps?.onBrowseMode("grid");
    });
    expect(container.querySelector('[data-testid="vault-pagination"]')?.textContent).toContain("2/250");
    const moreBtn = container.querySelector<HTMLButtonElement>('[data-testid="vault-load-more"]');
    await act(async () => {
      moreBtn?.click();
    });
    expect(stubs.fetchNextPage).toHaveBeenCalledOnce();

    await act(async () => {
      stubs.toolbarProps?.onView("trash");
    });
    expect(stubs.trashEnabledCalls.at(-1)).toBe(true);
  });
});
