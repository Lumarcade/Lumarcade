import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { VaultBrowser } from "./VaultBrowser";

const stubs = vi.hoisted(() => ({ replace: vi.fn((url: string) => window.history.replaceState(null, "", url)) }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { replace: stubs.replace } }) }));
vi.mock("../../util/privateDoor", () => ({ isPrivateDoor: () => true }));
vi.mock("../../api_client/user/hooks", () => ({ useCurrentUserSelfDetailsQuery: () => ({}) }));
vi.mock("../../api_client/vault/hooks", () => {
  const query = () => ({ data: [], isPending: false });
  const mutation = () => ({ mutate: vi.fn<() => void>(), isPending: false });
  return {
    useVaultAlbumsQuery: query,
    useVaultItemsQuery: query,
    useVaultNamesQuery: query,
    useVaultThumbStatusQuery: () => ({ data: { pending: 0 } }),
    useVaultTrashedItemsQuery: query,
    useCreateVaultAlbumMutation: mutation,
    useDeleteVaultAlbumMutation: mutation,
    useMoveOutVaultItemsMutation: mutation,
    usePurgeVaultItemsMutation: mutation,
    useTrashVaultItemsMutation: mutation,
  };
});
vi.mock("./VaultToolbar", () => ({ VaultToolbar: () => null }));
vi.mock("./VaultBrowserOverlays", () => ({
  VaultGridList: () => null,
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
});
