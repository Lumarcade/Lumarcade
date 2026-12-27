/**
 * 增量备份页（1.6.0.55）：选完照片先给结论，只把新的交给上传队列。
 */
import { MantineProvider } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { BackupPageContent } from "./BackupPageContent";

const stubs = vi.hoisted(() => ({
  start: vi.fn<(files: File[], album?: { id: number; title: string }, folder?: string) => void>(),
  retry: vi.fn<(ids: readonly string[]) => void>(),
  items: [] as Array<{ status: string; id: string; file: File }>,
  isUploading: false,
  result: { fresh: [] as File[], existing: [] as File[], failed: [] as File[] },
}));

// The page links out with a router Link; without a router it would throw.
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { children?: React.ReactNode }) => <a href="#photos">{props.children}</a>,
}));
vi.mock("./useUploadQueue", () => ({
  useUploadQueue: () => ({
    start: stubs.start,
    retry: stubs.retry,
    items: stubs.items,
    isUploading: stubs.isUploading,
  }),
}));
vi.mock("../../api_client/albums/hooks", () => ({
  useFetchUserAlbumsQuery: () => ({ data: [{ id: 3, title: "Porto" }] }),
}));
vi.mock("../../api_client/user/hooks/useCurrentUserSelfDetailsQuery", () => ({
  useCurrentUserSelfDetailsQuery: () => ({ data: { id: 1, username: "yuque" } }),
}));
vi.mock("./preflight", () => ({
  preflight: vi.fn<(files: readonly File[], userId: number) => Promise<typeof stubs.result>>(async () => stubs.result),
}));

const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });

beforeAll(async () => {
  // jsdom has no matchMedia, MantineProvider needs it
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
  // jsdom has no ResizeObserver, the album Select measures itself with one.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

async function render() {
  // A detached root is invisible to document.querySelector, which the picker is found through.
  document.body.replaceChildren();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MantineProvider env="test">
        <BackupPageContent />
      </MantineProvider>
    );
  });
  return document.body;
}

async function chooseFiles(names: string[]) {
  const input = document.querySelector<HTMLInputElement>('[data-testid="backup-input"]');
  if (input === null) throw new Error("no picker");
  Object.defineProperty(input, "files", { value: names.map(file), configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("the back-up page", () => {
  it("says how many of the chosen files are new, and uploads only those", async () => {
    stubs.result = { fresh: [file("new-1.jpg")], existing: [file("old-1.jpg"), file("old-2.jpg")], failed: [] };
    await render();

    await chooseFiles(["new-1.jpg", "old-1.jpg", "old-2.jpg"]);

    const body = document.body.textContent ?? "";
    expect(body).toContain("1 of 3 are new");
    expect(body).toContain("Skipping 2 duplicates");

    const upload = Array.from(document.querySelectorAll("button")).find(button =>
      button.textContent?.includes("Upload 1 new")
    );
    if (!upload) throw new Error("no upload button");
    await act(async () => {
      upload.click();
    });

    expect(stubs.start).toHaveBeenCalledTimes(1);
    expect(stubs.start.mock.calls[0]?.[0].map(f => f.name)).toEqual(["new-1.jpg"]);
  });

  it("says there is nothing to upload when the library holds everything", async () => {
    stubs.result = { fresh: [], existing: [file("old.jpg")], failed: [] };
    stubs.start.mockClear();
    await render();

    await chooseFiles(["old.jpg"]);

    expect(document.body.textContent).toContain("nothing to upload");
    expect(stubs.start).not.toHaveBeenCalled();
  });
});

it("counts late duplicates and retries just the selected failed video", async () => {
  stubs.result = { fresh: [file("a.jpg"), file("b.mov")], existing: [file("old.jpg")], failed: [] };
  stubs.items = [
    { status: "duplicate", id: "a", file: file("a.jpg") },
    { status: "error", id: "b", file: file("b.mov") },
  ];
  await render();
  await chooseFiles(["a.jpg", "b.mov", "old.jpg"]);
  const click = async (label: string) =>
    act(async () =>
      document.querySelectorAll("button").forEach(button => {
        if (button.textContent === label) button.click();
      })
    );
  await click(i18n.t("backup.upload", { count: 2 }));
  expect(document.body.textContent).toContain("2 skipped");
  await click(i18n.t("upload.retry"));
  expect(stubs.retry).toHaveBeenCalledWith(["b"]);
});

it("rechecks a single unreadable file while keeping the other new files", async () => {
  stubs.result = { fresh: [file("ok.jpg")], existing: [], failed: [file("retry.mov")] };
  stubs.items = [];
  await render();
  await chooseFiles(["ok.jpg", "retry.mov"]);
  stubs.result = { fresh: [file("retry.mov")], existing: [], failed: [] };
  await act(async () =>
    document.querySelectorAll("button").forEach(button => {
      if (button.textContent === i18n.t("upload.retry")) button.click();
    })
  );
  expect(document.body.textContent).toContain("Upload 2 new");
});
