import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import { defined } from "../util/defined.test-utils";
import { ChunkedUploadButton } from "./ChunkedUploadButton";
import type { UploadAvailability } from "./upload/useCanUpload";
import type { UploadQueue } from "./upload/useUploadQueue";

const stubs = vi.hoisted(() => ({
  availability: "ready" as UploadAvailability,
  start: vi.fn<(files: File[]) => void>(),
}));

vi.mock("./upload/useCanUpload", () => ({ useCanUpload: () => stubs.availability }));
vi.mock("./upload", () => ({
  useUpload: (): Pick<UploadQueue, "start" | "isUploading"> => ({ start: stubs.start, isUploading: false }),
}));
vi.mock("./upload/LibraryUploadModal", () => ({
  LibraryUploadModal: ({ opened }: { opened: boolean }) => (opened ? <div data-testid="upload-modal-open" /> : null),
}));

let root: Root;
let container: HTMLDivElement;

const render = async (availability: UploadAvailability) => {
  stubs.availability = availability;
  await act(async () => {
    root.render(
      <MantineProvider>
        <ChunkedUploadButton />
      </MantineProvider>
    );
  });
};

const uploadButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Upload items"]');

beforeAll(async () => {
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
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("ChunkedUploadButton", () => {
  it("opens the upload destination modal when clicked", async () => {
    await render("ready");
    expect(container.querySelector('[data-testid="upload-modal-open"]')).toBeNull();

    await act(async () => {
      defined(uploadButton()).click();
    });
    expect(container.querySelector('[data-testid="upload-modal-open"]')).not.toBeNull();
  });

  it("is disabled without a scan directory", async () => {
    await render("no_scan_directory");
    expect(uploadButton()).toHaveProperty("disabled", true);
  });

  it("is not shown when uploads are turned off", async () => {
    await render("off");
    expect(uploadButton()).toBeNull();
  });
});
