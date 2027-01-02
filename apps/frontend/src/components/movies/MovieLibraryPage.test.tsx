import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { MovieLibraryPage } from "./MovieLibraryPage";

const stubs = vi.hoisted(() => ({
  rootPath: "",
  total: 1,
  hasMore: false,
  queryCalls: [] as Array<{ q?: string; page?: number; page_size?: number }>,
  warningMock: vi.fn<(msg: string) => void>(),
  infoMock: vi.fn<(msg: string) => void>(),
  scanMutate: vi.fn<(_: undefined, opts?: { onSuccess?: (res: Record<string, unknown>) => void }) => void>(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("../../service/notifications", () => ({
  notification: {
    info: stubs.infoMock,
    warning: stubs.warningMock,
    requestFailed: vi.fn<() => void>(),
  },
}));

vi.mock("../../api_client/movies", () => ({
  moviePosterUrl: (id: number) => `/api/windows/movies/${id}/poster/`,
  useMovieConfigQuery: () => ({
    isLoading: false,
    data: {
      root_path: stubs.rootPath,
      has_tmdb_key: false,
      tmdb_enabled: false,
      last_scanned_at: null,
    },
  }),
  useUpdateMovieConfigMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useScanMoviesMutation: () => ({ mutate: stubs.scanMutate, isPending: false }),
  useScrapeMoviesMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useMoviesQuery: (params: { q?: string; page?: number; page_size?: number }) => {
    stubs.queryCalls.push(params);
    return {
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn<() => Promise<void>>(async () => {}),
      data: {
        items: [
          {
            id: 1,
            title: "星际穿越",
            rel_dir: "科幻",
            file_name: "Interstellar.mp4",
            duration_sec: 1000,
            width: 1920,
            height: 1080,
            file_size: 123456,
            has_poster: false,
            subtitles: [{ index: 0, label: "zh", ext: ".srt" }],
            tmdb_id: null,
            overview: "",
            rating: 8.8,
            release_year: 2014,
            genres: ["科幻"],
            position_sec: 250,
            last_watched_at: "2027-01-01T00:00:00Z",
          },
        ],
        continue_watching: [
          {
            id: 1,
            title: "星际穿越",
            rel_dir: "科幻",
            file_name: "Interstellar.mp4",
            duration_sec: 1000,
            width: 1920,
            height: 1080,
            file_size: 123456,
            has_poster: false,
            subtitles: [{ index: 0, label: "zh", ext: ".srt" }],
            tmdb_id: null,
            overview: "",
            rating: 8.8,
            release_year: 2014,
            genres: ["科幻"],
            position_sec: 250,
            last_watched_at: "2027-01-01T00:00:00Z",
          },
        ],
        folders: ["科幻"],
        years: [2014],
        genres: ["科幻"],
        total: stubs.total,
        page: params.page ?? 1,
        page_size: params.page_size ?? 48,
        has_more: stubs.hasMore,
      },
    };
  },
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
  vi.useRealTimers();
  container?.remove();
  container = null;
  stubs.total = 1;
  stubs.hasMore = false;
  stubs.queryCalls = [];
  stubs.warningMock.mockClear();
  stubs.infoMock.mockClear();
  stubs.scanMutate.mockClear();
});

describe("MovieLibraryPage", () => {
  it("shows onboarding card when unconfigured", async () => {
    stubs.rootPath = "";
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MantineProvider>
          <MovieLibraryPage />
        </MantineProvider>
      );
    });
    expect(container.querySelector("[data-testid='movie-setup-card']")).not.toBeNull();
  });

  it("renders continue watching and movie poster wall when configured", async () => {
    stubs.rootPath = "D:/Movies";
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MantineProvider>
          <MovieLibraryPage />
        </MantineProvider>
      );
    });
    const text = container.textContent ?? "";
    expect(text).toContain("继续观看");
    expect(text).toContain("星际穿越");
    expect(text).toContain("8.8");
  });

  it("debounces search input by 300ms, paginates, and resets to page 1 on new search", async () => {
    vi.useFakeTimers();
    stubs.rootPath = "D:/Movies";
    stubs.total = 120;
    stubs.hasMore = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MantineProvider>
          <MovieLibraryPage />
        </MantineProvider>
      );
    });

    const nextBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("下一页"));
    await act(async () => {
      nextBtn?.click();
    });
    expect(stubs.queryCalls.at(-1)).toMatchObject({ page: 2, page_size: 48 });

    const input = container.querySelector<HTMLInputElement>('input[placeholder="搜索片名"]');
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "沙丘");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(stubs.queryCalls.at(-1)?.q).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(stubs.queryCalls.at(-1)).toMatchObject({ q: "沙丘", page: 1, page_size: 48 });
  });

  it("warns gently when scan reports incomplete or skipped_prune", async () => {
    stubs.rootPath = "D:/Movies";
    stubs.scanMutate.mockImplementation((_arg, opts) => {
      opts?.onSuccess?.({
        scanned: 20,
        added: 1,
        updated: 0,
        removed: 0,
        incomplete: true,
        skipped_prune: true,
      });
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MantineProvider>
          <MovieLibraryPage />
        </MantineProvider>
      );
    });

    const rescanBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("重新扫描目录"));
    await act(async () => {
      rescanBtn?.click();
    });
    expect(stubs.warningMock).toHaveBeenCalledOnce();
    expect(stubs.warningMock.mock.calls[0]?.[0]).toContain("部分目录读取失败");
  });
});
