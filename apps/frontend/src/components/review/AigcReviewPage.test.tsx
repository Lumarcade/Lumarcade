import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { AigcReviewPage } from "./AigcReviewPage";

const stubs = vi.hoisted(() => ({
  mutateMock: vi.fn<(...args: unknown[]) => void>(),
  refetchMock: vi.fn<() => Promise<void>>(async () => {}),
  queryCalls: [] as Array<{ minScore: number; status: string; page: number; pageSize: number }>,
  isError: false,
  hasMore: false,
  total: 2,
}));

vi.mock("../../api_client/review", () => ({
  useAigcReviewQuery: (minScore: number, status: string, page: number, pageSize: number) => {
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
            total: stubs.total,
            page,
            page_size: pageSize,
            has_more: stubs.hasMore,
          },
    };
  },
  useAigcReviewActionMutation: () => ({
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
  stubs.total = 2;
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

  it("paginates when has_more is true and resets to page 1 on tab change", async () => {
    stubs.hasMore = true;
    stubs.total = 90;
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

    const nextBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("下一页"));
    await act(async () => {
      nextBtn?.click();
    });
    expect(stubs.queryCalls.at(-1)?.page).toBe(2);
    expect(stubs.queryCalls.at(-1)?.pageSize).toBe(40);

    const confirmedTab = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("已确认 AI"));
    await act(async () => {
      confirmedTab?.click();
    });
    expect(stubs.queryCalls.at(-1)?.page).toBe(1);
    expect(stubs.queryCalls.at(-1)?.status).toBe("confirmed");
  });

  it("shows error alert with retry instead of empty state when request fails", async () => {
    stubs.isError = true;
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
    expect(text).toContain("加载审阅列表失败");
    expect(text).not.toContain("当前筛选条件下没有疑似 AI 生成的内容");
    const retryBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("重试"));
    await act(async () => {
      retryBtn?.click();
    });
    expect(stubs.refetchMock).toHaveBeenCalledOnce();
  });
});
