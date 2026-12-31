import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { NsfwReviewPage } from "./NsfwReviewPage";

const mutateMock = vi.fn<(...args: unknown[]) => void>();

vi.mock("../../api_client/review", () => ({
  useNsfwReviewQuery: () => ({
    isLoading: false,
    data: {
      items: [
        {
          image_hash: "nsfw-1",
          video: false,
          taken_at: null,
          aigc_score: null,
          aigc_source: "",
          aigc_peak_frame_score: null,
          aigc_status: "pending",
          nsfw_score: 0.92,
          nsfw_status: "pending",
        },
      ],
      total: 1,
      page: 1,
      page_size: 40,
      has_more: false,
    },
  }),
  useNsfwReviewActionMutation: () => ({
    mutate: mutateMock,
    isPending: false,
  }),
}));

let container: HTMLDivElement | null = null;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof globalThis.ResizeObserver === "undefined") {
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ResizeObserverStub;
  }
  await i18n.changeLanguage("zh_Hans");
});

afterEach(() => {
  container?.remove();
  container = null;
  mutateMock.mockClear();
});

describe("NsfwReviewPage", () => {
  it("blurs thumbnails by default and reveals on click", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <NsfwReviewPage />
        </MantineProvider>
      );
    });

    const blurredBox = container.querySelector("[data-blurred]");
    expect(blurredBox?.getAttribute("data-blurred")).toBe("true");

    await act(async () => {
      blurredBox?.parentElement?.click();
    });
    expect(blurredBox?.getAttribute("data-blurred")).toBe("false");
  });
});
