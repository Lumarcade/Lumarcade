import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { click, dialogButton, renderInMantine, setUpMantineDom } from "../modals/confirmModal.test-utils";
import { StoryButton } from "./StoryDrawer";
import { markdown, renderStory } from "./storyExport";

const item = { image_hash: "a", filename: "a.jpg", place: "York", time: "10:30", caption: "Lake" };
const story = {
  title: "Trip",
  intro: "Hello",
  places: ["York"],
  total_days: 1,
  days: [{ date: "2025-03-02", items: [item, { ...item, image_hash: "b", filename: "b.jpg" }] }],
};
const post = vi.hoisted(() => vi.fn<() => Promise<typeof story>>());
vi.mock("../../api_client/api", () => ({ apiClient: { post } }));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => hash } }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("edits, orders, removes and exports the selection", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  post.mockResolvedValue(story);
  const source = { image_hashes: ["a", "b"] };
  const { container, rerender } = await renderInMantine(<StoryButton source={source} count={1} />);
  const button = () => container.querySelector("button");
  expect(button()?.getAttribute("aria-disabled")).toBe("true");
  await rerender(<StoryButton source={source} count={2} />);
  await act(async () => button()?.click());
  expect(post).toHaveBeenCalledWith("/windows/story/", source);
  function change(selector: string, value: string) {
    const el = document.querySelector(selector);
    if (!el) throw new Error(selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  act(() => {
    change("input", "Weekend");
    change('textarea[aria-label="Caption"]', "Sunrise");
  });
  await click(dialogButton("Move down"));
  await click(dialogButton("Remove from draft"));
  const writeText = vi.fn<(text: string) => Promise<void>>();
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  await click(dialogButton("Copy Markdown"));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# Weekend"));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("a.jpg · Sunrise"));
  const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, { createObjectURL: () => "blob:test", revokeObjectURL: vi.fn(() => {}) })
  );
  await click(dialogButton("Download Markdown"));
  const link = save.mock.instances[0];
  expect(link instanceof HTMLAnchorElement && link.download).toBe("story.md");
  await click(dialogButton("Remove from draft"));
  expect(document.body.textContent).toContain("No available photos");
});
it("formats day, time, place and filename", () => {
  expect(markdown(story, "?")).toContain("## 2025-03-02\n\n- 10:30 · York · a.jpg · Lake");
});
it("draws thumbnails and placeholders and rejects unsafe heights", async () => {
  const fillText = vi.fn<CanvasRenderingContext2D["fillText"]>();
  const drawImage = vi.fn<CanvasRenderingContext2D["drawImage"]>();
  const ctx = {
    canvas: document.createElement("canvas"),
    transferFromImageBitmap: () => {},
    fillText,
    drawImage,
    fillRect: vi.fn(() => {}),
    measureText: () => ({ width: 10 }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob([], { type: "image/png" })));
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 300;
      naturalHeight = 200;
      onload?: () => void;
      onerror?: () => void;
      set src(value: string) {
        if (value === "a") this.onload?.();
        else this.onerror?.();
      }
    }
  );
  expect((await renderStory(story, "?", "missing")).type).toBe("image/png");
  expect(drawImage).toHaveBeenCalledOnce();
  expect(fillText).toHaveBeenCalledWith("missing", expect.any(Number), expect.any(Number), 180);
  await expect(
    renderStory({ ...story, days: Array.from({ length: 30 }, () => story.days).flat() }, "?", "missing")
  ).rejects.toThrow(RangeError);
});
