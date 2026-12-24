import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { BlindBoxModal } from "./BlindBoxCard";

const { get, setFavoriteMutateAsync, markDeletedMutateAsync } = vi.hoisted(() => ({
  get: vi.fn<(url: string) => Promise<unknown>>(),
  setFavoriteMutateAsync: vi.fn(async () => ({})),
  markDeletedMutateAsync: vi.fn(async () => ({ count: 1 })),
}));

vi.mock("../../api_client/api", () => ({ apiClient: { get } }));
vi.mock("../../api_client/photos/hooks", () => ({
  useSetFavoritePhotosMutation: () => ({ mutateAsync: setFavoriteMutateAsync }),
  useMarkPhotosDeletedMutation: () => ({ mutateAsync: markDeletedMutateAsync }),
}));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => `thumb://${hash}` } }));
vi.mock("../lightbox", () => ({
  Lightbox: ({ selectedImage, onCloseRequest }: { selectedImage: string; onCloseRequest: () => void }) => (
    <div data-testid="mock-lightbox">
      <span>{selectedImage}</span>
      <button type="button" onClick={onCloseRequest}>
        close-lightbox
      </button>
    </div>
  ),
}));
vi.mock("../modals/AlbumEdit/AlbumEditModal", () => ({
  AlbumEditModal: ({
    isOpen,
    selection,
  }: {
    isOpen: boolean;
    selection: { kind: string; items?: { id: string }[] };
  }) => (isOpen ? <div data-testid="mock-album-modal">{selection.items?.[0]?.id}</div> : null),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it("draws a blind box photo, supports favorite, album, trash, next, and lightbox", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  get
    .mockResolvedValueOnce({
      item: {
        id: "101",
        image_hash: "h1",
        video: false,
        taken: "2020-05-01T10:00:00Z",
        place: "Hangzhou",
        favorite: false,
      },
      remaining: 3,
    })
    .mockResolvedValueOnce({
      item: { id: "102", image_hash: "h2", video: true, taken: null, place: "", favorite: true },
      remaining: 2,
    })
    .mockResolvedValueOnce({ item: null, remaining: 0 });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const findButton = (label: string) =>
    [...document.querySelectorAll("button")].find(el => el.textContent?.includes(label));

  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BlindBoxModal onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("2020-05-01"));
    expect(document.body.textContent).toContain("Hangzhou");
    expect(document.body.textContent).toContain("3 more in this pool");

    await act(async () => findButton("Favorite")?.click());
    expect(setFavoriteMutateAsync).toHaveBeenCalledWith({ image_hashes: ["h1"], favorite: true });
    expect(findButton("Unfavorite")).toBeDefined();

    await act(async () => findButton("Add to album")?.click());
    expect(document.querySelector('[data-testid="mock-album-modal"]')?.textContent).toBe("101");

    const img = document.querySelector('img[src="thumb://h1"]');
    expect(img).not.toBeNull();
    await act(async () => img?.closest("button")?.click());
    expect(document.querySelector('[data-testid="mock-lightbox"]')?.textContent).toContain("h1");
    await act(async () => findButton("close-lightbox")?.click());

    await act(async () => findButton("Move to trash")?.click());
    expect(markDeletedMutateAsync).toHaveBeenCalledWith({ image_hashes: ["h1"], deleted: true });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Unknown date"));
    expect(get).toHaveBeenLastCalledWith("/windows/blind-box/?exclude=h1");

    await act(async () => findButton("Another one")?.click());
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("You have gone through all available memories in this round.")
    );
    expect(get).toHaveBeenLastCalledWith("/windows/blind-box/?exclude=h1%2Ch2");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("shows empty state when no eligible photos exist", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  get.mockResolvedValueOnce({ item: null, remaining: 0 });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <BlindBoxModal onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("No eligible photos in your library right now.")
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
