import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { MovieLibraryPage } from "./MovieLibraryPage";

const stubs = vi.hoisted(() => ({
  rootPath: "",
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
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
  useScanMoviesMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useScrapeMoviesMutation: () => ({ mutate: vi.fn<() => void>(), isPending: false }),
  useMoviesQuery: () => ({
    isLoading: false,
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
      total: 1,
    },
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
});
