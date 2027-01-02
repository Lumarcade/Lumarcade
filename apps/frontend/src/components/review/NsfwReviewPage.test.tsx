import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { NsfwReviewPage } from "./NsfwReviewPage";

const stubs = vi.hoisted(() => ({
  mutateMock: vi.fn<(...args: unknown[]) => void>(),
  refetchMock: vi.fn<() => Promise<void>>(async () => {}),
  queryCalls: [] as Array<{ minScore: number; status: string; page: number; pageSize: number }>,
  isError: false,
  hasMore: false,
  total: 1,
}));

vi.mock("../../api_client/review", () => ({
  useNsfwReviewQuery: (minScore: number, status: string, page: number, pageSize: number) => {
    stubs.queryCalls.push({ minScore, status, page, pageSize });
    return {
      isLoading: false,
      isFetching: false,
      isError: stubs.isError,
      refetch: stubs.refetchMock,
      data: stubs.isError
        ? undefined
        : {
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
            total: stubs.total,
            page,
            page_size: pageSize,
            has_more: stubs.hasMore,
          },
    };
  },
  useNsfwReviewActionMutation: () => ({
    mutate: stubs.mutateMock,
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
  stubs.mutateMock.mockClear();
  stubs.refetchMock.mockClear();
  stubs.queryCalls = [];
  stubs.isError = false;
  stubs.hasMore = false;
  stubs.total = 1;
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

  it("paginates when has_more is true and resets to page 1 on tab change", async () => {
    stubs.hasMore = true;
    stubs.total = 85;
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

    const nextBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("下一页"));
    await act(async () => {
      nextBtn?.click();
    });
    expect(stubs.queryCalls.at(-1)?.page).toBe(2);
    expect(stubs.queryCalls.at(-1)?.pageSize).toBe(40);

    const ignoredTab = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("已忽略"));
    await act(async () => {
      ignoredTab?.click();
    });
    expect(stubs.queryCalls.at(-1)?.page).toBe(1);
    expect(stubs.queryCalls.at(-1)?.status).toBe("ignored");
  });

  it("shows error alert with retry instead of empty state when request fails", async () => {
    stubs.isError = true;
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

    const text = container.textContent ?? "";
    expect(text).toContain("加载审阅列表失败");
    expect(text).not.toContain("当前筛选条件下没有疑似敏感内容");
    const retryBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("重试"));
    await act(async () => {
      retryBtn?.click();
    });
    expect(stubs.refetchMock).toHaveBeenCalledOnce();
  });
});
