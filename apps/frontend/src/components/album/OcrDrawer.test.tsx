import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { OcrDrawer } from "./OcrDrawer";

const { get, view } = vi.hoisted(() => ({
  get: vi.fn(async (endpoint: string) => ({
    items: endpoint.includes("kind=all") ? [{ image_hash: "sample", snippet: "receipt 123" }] : [],
    has_more: false,
  })),
  view: vi.fn<(selected: string) => void>(),
}));
vi.mock("../../api_client/api", () => ({ apiClient: { get } }));
vi.mock("../lightbox", () => ({
  Lightbox: ({ selectedImage, onCloseRequest }: { selectedImage: string; onCloseRequest: () => void }) => {
    view(selectedImage);
    return <button onClick={onCloseRequest}>Close viewer</button>;
  },
}));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: vi.fn<(hash: string) => string>() } }));

it("queries the selected document category and shows an empty state", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <QueryClientProvider client={client}>
            <OcrDrawer opened onClose={vi.fn<() => void>()} />
          </QueryClientProvider>
        </MantineProvider>
      );
    });
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/photos/ocr-drawer/?kind=all&q=&page=1"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("receipt 123"));
    const card = Array.from(document.querySelectorAll("button")).find(button =>
      button.textContent?.includes("receipt 123")
    );
    await act(async () => card?.click());
    expect(view).toHaveBeenCalledWith("sample");
    const closeViewer = Array.from(document.querySelectorAll("button")).find(
      button => button.textContent === "Close viewer"
    );
    await act(async () => closeViewer?.click());
    const documentButton = Array.from(document.querySelectorAll("button")).find(
      button => button.textContent === "Documents"
    );
    expect(documentButton).toBeDefined();
    await act(async () => documentButton?.click());
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/photos/ocr-drawer/?kind=documents&q=&page=1"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("No matching items."));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

it("debounces search input before querying the backend", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  get.mockClear();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <QueryClientProvider client={client}>
            <OcrDrawer opened onClose={vi.fn<() => void>()} />
          </QueryClientProvider>
        </MantineProvider>
      );
    });
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/photos/ocr-drawer/?kind=all&q=&page=1"));
    get.mockClear();

    const input = document.querySelector("input");
    expect(input).not.toBeNull();
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setValue?.call(input, "i");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      setValue?.call(input, "inv");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(get).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/photos/ocr-drawer/?kind=all&q=inv&page=1"));
    expect(get).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
