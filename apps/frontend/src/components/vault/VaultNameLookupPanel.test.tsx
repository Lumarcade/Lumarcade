import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { VaultNameLookupPanel } from "./VaultNameLookupPanel";

const stubs = vi.hoisted(() => ({
  names: [
    {
      id: 101,
      album_id: null,
      name: "private_clip.mp4",
      media_type: "video",
      size: 2048,
      created_at: "2026-12-17T00:00:00Z",
      has_library_photo: false,
    },
  ],
  pullMutate: vi.fn<(id: number, opts?: { onSuccess?: (item: unknown) => void }) => void>(),
  moveOut: vi.fn<(id: number) => void>(),
  onPulled: vi.fn<(item: unknown) => void>(),
}));

vi.mock("../../api_client/vault/hooks", () => ({
  useVaultNamesQuery: () => ({ data: { count: stubs.names.length, results: stubs.names }, isPending: false }),
  usePullVaultItemMutation: () => ({ mutate: stubs.pullMutate, isPending: false }),
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  stubs.pullMutate.mockReset();
  stubs.moveOut.mockReset();
  stubs.onPulled.mockReset();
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

describe("VaultNameLookupPanel", () => {
  it("renders pure-text names with zero thumbnails and pulls a single item on demand", async () => {
    const pulled = {
      id: 101,
      album_id: null,
      name: "private_clip.mp4",
      media_type: "video",
      size: 2048,
      created_at: "2026-12-17T00:00:00Z",
      has_thumb: false,
      thumb_url: null,
      file_url: "/api/vault/items/101/file/?sig=test",
    };
    stubs.pullMutate.mockImplementation((_id, opts) => opts?.onSuccess?.(pulled));

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <VaultNameLookupPanel
            grant="tok-1"
            albumId={null}
            movingOut={false}
            onMoveOut={stubs.moveOut}
            onPulledItem={stubs.onPulled}
          />
        </MantineProvider>
      );
    });

    expect(container.querySelectorAll("img").length).toBe(0);
    expect(container.textContent).toContain("private_clip.mp4");

    const pullBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Pull & view"));
    expect(pullBtn).toBeDefined();
    await act(async () => pullBtn?.click());

    expect(stubs.pullMutate).toHaveBeenCalledWith(101, expect.any(Object));
    expect(stubs.onPulled).toHaveBeenCalledWith(pulled);
  });

  it("renders at most 100 rows initially for large vaults", async () => {
    const original = stubs.names;
    stubs.names = Array.from({ length: 150 }, (_, index) => ({
      id: index + 1,
      album_id: null,
      name: `vault_item_${index + 1}.jpg`,
      media_type: "image",
      size: 1024,
      created_at: "2026-12-17T00:00:00Z",
      has_library_photo: false,
    }));
    try {
      await act(async () => {
        root?.render(
          <MantineProvider env="test">
            <VaultNameLookupPanel
              grant="tok-1"
              albumId={null}
              movingOut={false}
              onMoveOut={stubs.moveOut}
              onPulledItem={stubs.onPulled}
            />
          </MantineProvider>
        );
      });

      expect(container.textContent).toContain("vault_item_1.jpg");
      expect(container.textContent).toContain("vault_item_100.jpg");
      expect(container.textContent).not.toContain("vault_item_101.jpg");
    } finally {
      stubs.names = original;
    }
  });
});
