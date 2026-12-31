import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { AigcReviewPage } from "./AigcReviewPage";

const mutateMock = vi.fn<(...args: unknown[]) => void>();

vi.mock("../../api_client/review", () => ({
  useAigcReviewQuery: () => ({
    isLoading: false,
    data: {
      items: [
        {
          image_hash: "img-meta",
          video: false,
          taken_at: null,
          aigc_score: 1.0,
          aigc_source: "metadata:ComfyUI",
          aigc_peak_frame_score: 1.0,
          aigc_status: "pending",
          nsfw_score: null,
          nsfw_status: "pending",
        },
        {
          image_hash: "vid-vis",
          video: true,
          taken_at: null,
          aigc_score: 0.74,
          aigc_source: "visual",
          aigc_peak_frame_score: 0.89,
          aigc_status: "pending",
          nsfw_score: null,
          nsfw_status: "pending",
        },
      ],
      total: 2,
      page: 1,
      page_size: 40,
      has_more: false,
    },
  }),
  useAigcReviewActionMutation: () => ({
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

describe("AigcReviewPage", () => {
  it("renders metadata and video peak score badges in plain Chinese", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <AigcReviewPage />
        </MantineProvider>
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("100%");
    expect(text).toContain("ComfyUI");
    expect(text).toContain("74%");
    expect(text).toContain("89%");
  });
});
