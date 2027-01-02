import { folderKeys, photoGridKeys, Photoset } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { PendingFolderStrip } from "./PendingFolderStrip";

const stubs = vi.hoisted(() => ({
  data: undefined as
    | {
        folder: string;
        items: Array<{
          id: string;
          name: string;
          path: string;
          kind: "image" | "video";
          size: number;
          mtime: string;
          is_writing: boolean;
        }>;
        total?: number;
        truncated: boolean;
      }
    | undefined,
  refetch: vi.fn<() => void>(),
  isPrivateDoor: false,
}));

vi.mock("../../api_client/folders/hooks/usePendingFolderItemsQuery", async importOriginal => {
  const actual = await importOriginal<typeof import("../../api_client/folders/hooks/usePendingFolderItemsQuery")>();
  return {
    ...actual,
    usePendingFolderItemsQuery: () => ({
      data: stubs.data,
      isFetching: false,
      refetch: stubs.refetch,
    }),
  };
});

vi.mock("../../util/privateDoor", () => ({
  isPrivateDoor: () => stubs.isPrivateDoor,
}));

beforeAll(async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.clearAllMocks();
  stubs.isPrivateDoor = false;
  stubs.data = undefined;
});

let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  document.body.innerHTML = "";
});

describe("PendingFolderStrip", () => {
  it("renders pending and writing items, opens video preview modal, and invalidates grid when cleared", async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    stubs.data = {
      folder: "/data/scan/trip",
      truncated: false,
      items: [
        {
          id: "pending-1",
          name: "new_clip.mp4",
          path: "/data/scan/trip/new_clip.mp4",
          kind: "video",
          size: 4096,
          mtime: "2026-12-29T00:00:00Z",
          is_writing: false,
        },
        {
          id: "pending-2",
          name: "copying.jpg",
          path: "/data/scan/trip/copying.jpg",
          kind: "image",
          size: 1024,
          mtime: "2026-12-29T00:00:00Z",
          is_writing: true,
        },
      ],
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());

    const renderStrip = async () => {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <MantineProvider env="test">
              <PendingFolderStrip folderPath="/data/scan/trip" />
            </MantineProvider>
          </QueryClientProvider>
        );
      });
    };

    await renderStrip();
    expect(container.textContent).toContain("new_clip.mp4");
    expect(container.textContent).toContain("copying.jpg");
    expect(container.textContent).toContain("Pending");
    expect(container.textContent).toContain("Writing");

    const clickableCard = container.querySelector<HTMLElement>('[data-testid="pending-item-pending-1"]');
    expect(clickableCard).not.toBeNull();
    await act(async () => {
      clickableCard?.click();
    });

    const video = document.querySelector<HTMLVideoElement>("video");
    expect(video).not.toBeNull();
    expect(video?.getAttribute("src")).toContain("/api/windows/folders/pending/stream/?path=");

    stubs.data = { folder: "/data/scan/trip", truncated: false, items: [] };
    await renderStrip();

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: photoGridKeys.dateAlbumLists(Photoset.NONE),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: folderKeys.all,
    });
  });

  it("displays backend total count when truncated and backs off polling cadence", async () => {
    const { createPendingFolderRefetchInterval } =
      await import("../../api_client/folders/hooks/usePendingFolderItemsQuery");
    const interval = createPendingFolderRefetchInterval("/data/scan/trip");
    const sample = {
      folder: "/data/scan/trip",
      total: 350,
      truncated: true,
      items: [
        {
          id: "pending-1",
          name: "new_clip.mp4",
          path: "/data/scan/trip/new_clip.mp4",
          kind: "video" as const,
          size: 4096,
          mtime: "2026-12-29T00:00:00Z",
          is_writing: false,
        },
        {
          id: "pending-2",
          name: "copying.jpg",
          path: "/data/scan/trip/copying.jpg",
          kind: "image" as const,
          size: 1024,
          mtime: "2026-12-29T00:00:00Z",
          is_writing: true,
        },
      ],
    };

    expect(interval({ state: { data: sample } })).toBe(8000);
    expect(interval({ state: { data: sample } })).toBe(12000);
    expect(interval({ state: { data: sample } })).toBe(20000);
    expect(interval({ state: { data: { ...sample, total: 349 } } })).toBe(8000);
    expect(interval({ state: { data: { ...sample, items: [], total: 0, truncated: false } } })).toBe(false);

    stubs.data = sample;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());

    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MantineProvider env="test">
            <PendingFolderStrip folderPath="/data/scan/trip" />
          </MantineProvider>
        </QueryClientProvider>
      );
    });

    expect(container.textContent).toContain("350");
    expect(container.textContent).toContain("Showing first 2 of 350");
  });
});
