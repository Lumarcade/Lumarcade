import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { SwipeCleanup } from "./SwipeCleanup";

const { get, mutateAsync } = vi.hoisted(() => ({
  get: vi.fn(async () => ({
    items: [
      { image_hash: "first", video: false },
      { image_hash: "second", video: false },
    ],
  })),
  mutateAsync: vi.fn(async () => ({ count: 1 })),
}));
vi.mock("../../api_client/api", () => ({ apiClient: { get } }));
vi.mock("../../api_client/photos/hooks", () => ({ useMarkPhotosDeletedMutation: () => ({ mutateAsync }) }));
vi.mock("../../api_client/vault/hooks", () => ({ useVaultStatusQuery: () => ({ data: { has_passphrase: false } }) }));
vi.mock("../vault/MoveToVaultModal", () => ({ MoveToVaultModal: () => null }));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => hash } }));

it("opens blurry candidates for review without any automatic trash action", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const root = createRoot(document.createElement("div"));
  const before = mutateAsync.mock.calls.length;
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <SwipeCleanup initialPool="blurry" onClose={() => {}} />
        </MantineProvider>
      );
    });
    expect(get).toHaveBeenCalledWith("/windows/cleanup/?pool=blurry");
    expect(mutateAsync.mock.calls).toHaveLength(before);
  } finally {
    await act(async () => root.unmount());
  }
});

it("moves an item to trash, restores it on undo and keeps it on the right action", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (label: string) => [...document.querySelectorAll("button")].find(el => el.textContent === label);
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <SwipeCleanup onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("0 / 2"));
    await act(async () => button("Move to trash")?.click());
    expect(mutateAsync).toHaveBeenCalledWith({ image_hashes: ["first"], deleted: true });
    expect(document.body.textContent).toContain("1 / 2");
    await act(async () => button("Undo last action")?.click());
    expect(mutateAsync).toHaveBeenCalledWith({ image_hashes: ["first"], deleted: false });
    expect(document.body.textContent).toContain("0 / 2");
    await act(async () => button("Keep")?.click());
    expect(document.body.textContent).toContain("1 / 2");
    await act(async () => button("Undo last action")?.click());
    const card = document.querySelector('img[alt="Photo to review"]')?.parentElement;
    expect(card).toBeDefined();
    if (!card) throw new Error("Missing card");
    card.setPointerCapture = vi.fn<(pointerId: number) => void>();
    const pointer = (type: string, x: number, y: number) =>
      act(async () => {
        card.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 1,
            isPrimary: true,
            pointerType: "touch",
            bubbles: true,
            clientX: x,
            clientY: y,
          })
        );
      });
    await pointer("pointerdown", 200, 200);
    await pointer("pointerup", 210, 200);
    expect(document.body.textContent).toContain("0 / 2");
    await pointer("pointerdown", 200, 200);
    await pointer("pointermove", 100, 200);
    await pointer("pointerup", 100, 200);
    expect(mutateAsync).toHaveBeenLastCalledWith({ image_hashes: ["first"], deleted: true });
    expect(document.body.textContent).toContain("1 / 2");
    await act(async () => button("Undo last action")?.click());
    await pointer("pointerdown", 100, 200);
    await pointer("pointerup", 200, 200);
    expect(document.body.textContent).toContain("1 / 2");
    await pointer("pointerdown", 200, 200);
    await pointer("pointerup", 200, 100);
    expect(document.body.textContent).toContain("Set up your private space first.");
    await act(async () => button("Private space")?.click());
    expect(document.body.textContent).toContain("Set up your private space first.");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
