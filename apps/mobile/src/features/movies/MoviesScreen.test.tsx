import { act, fireEvent, waitFor } from "@testing-library/react-native";
import type { MovieConfig, MovieItem, MovieListResponse } from "@librephotos/api-client";
import { MoviesScreen } from "./MoviesScreen";
import { jsonResponse, makeMockClient, mockRouter, renderWithProviders } from "@/test/test-utils";
import { useSettingsStore } from "@/stores/settings";
import { tokenStorage } from "@/lib/tokenStorage";

const SAMPLE_MOVIE: MovieItem = {
  id: 1,
  title: "Interstellar",
  rel_dir: "Sci-Fi",
  file_name: "interstellar.mp4",
  duration_sec: 10000,
  width: 1920,
  height: 1080,
  file_size: 1024 * 1024 * 500,
  has_poster: true,
  subtitles: [{ index: 0, label: "English", ext: ".srt" }],
  tmdb_id: 157336,
  overview: "Space expedition.",
  rating: 8.6,
  release_year: 2014,
  genres: ["Sci-Fi"],
  position_sec: 2500,
  last_watched_at: "2026-12-30T10:00:00Z",
};

const SECOND_MOVIE: MovieItem = {
  ...SAMPLE_MOVIE,
  id: 2,
  title: "Totoro",
  rel_dir: "Anime",
  file_name: "totoro.mp4",
  position_sec: 0,
  last_watched_at: null,
  has_poster: false,
  rating: null,
};

function makeListResponse(items: MovieItem[] = [SAMPLE_MOVIE, SECOND_MOVIE]): MovieListResponse {
  return {
    items,
    continue_watching: [SAMPLE_MOVIE],
    folders: ["Anime", "Sci-Fi"],
    years: [2014],
    genres: ["Sci-Fi"],
    total: items.length,
  };
}

describe("MoviesScreen", () => {
  const router = mockRouter();

  beforeEach(() => {
    jest.clearAllMocks();
    useSettingsStore.setState({ serverUrl: "https://test.local" });
    jest.spyOn(tokenStorage, "getAccessToken").mockResolvedValue("movie-jwt");
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows onboarding when movie root folder is not configured", async () => {
    const config: MovieConfig = { root_path: "", has_tmdb_key: false, tmdb_enabled: false, last_scanned_at: null };
    const client = makeMockClient(async (url) => {
      if (url.includes("/windows/movies/config/")) return jsonResponse(config);
      return jsonResponse({}, 404);
    });

    const { getByTestId } = renderWithProviders(<MoviesScreen />, client);
    await waitFor(() => expect(getByTestId("movies-unconfigured")).toBeTruthy());
  });

  it("renders continue watching, switches between posters and folders, searches, and triggers rescan", async () => {
    const calls: string[] = [];
    const config: MovieConfig = {
      root_path: "D:/Movies",
      has_tmdb_key: false,
      tmdb_enabled: false,
      last_scanned_at: "2026-12-30T10:00:00Z",
    };

    const client = makeMockClient(async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/windows/movies/config/")) return jsonResponse(config);
      if (url.includes("/windows/movies/scan/")) {
        return jsonResponse({ scanned: 2, added: 1, updated: 1, removed: 0 });
      }
      if (url.includes("/windows/movies/")) {
        return jsonResponse(makeListResponse());
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, getByText } = renderWithProviders(<MoviesScreen />, client);

    await waitFor(() => expect(getByTestId("movies-continue-watching")).toBeTruthy());
    expect(getByTestId("movies-continue-1")).toBeTruthy();
    expect(getByTestId("movies-continue-bar-1")).toHaveStyle({ width: "25%" });
    expect(getByTestId("movies-card-1")).toBeTruthy();
    expect(getByTestId("movies-card-2")).toBeTruthy();

    fireEvent.press(getByTestId("movies-continue-1"));
    expect(router.push).toHaveBeenCalledWith("/movie/1");

    fireEvent.press(getByTestId("movies-view-toggle-folders"));
    await waitFor(() => expect(getByTestId("movies-folder-chip-Sci-Fi")).toBeTruthy());
    fireEvent.press(getByTestId("movies-folder-chip-Sci-Fi"));
    await waitFor(() => expect(calls.some((c) => c.includes("folder=Sci-Fi"))).toBe(true));

    fireEvent.changeText(getByTestId("movies-search"), "Totoro");
    await waitFor(() => expect(calls.some((c) => c.includes("q=Totoro"))).toBe(true), { timeout: 1500 });

    fireEvent.press(getByTestId("movies-scan-btn"));
    await waitFor(() => expect(getByTestId("movies-scan-notice")).toBeTruthy());
    expect(getByText(/Scan complete/)).toBeTruthy();
    expect(calls.some((c) => c.startsWith("POST ") && c.includes("/windows/movies/scan/"))).toBe(true);
    // Verify strictly isolated from private space endpoints
    expect(calls.some((c) => c.includes("/vault/"))).toBe(false);
  });

  it("debounces search input by 300ms and requests page 1", async () => {
    const movieCalls: string[] = [];
    const config: MovieConfig = {
      root_path: "D:/Movies",
      has_tmdb_key: false,
      tmdb_enabled: false,
      last_scanned_at: "2026-12-30T10:00:00Z",
    };

    const client = makeMockClient(async (url) => {
      if (url.includes("/windows/movies/config/")) return jsonResponse(config);
      if (url.includes("/windows/movies/")) {
        movieCalls.push(url);
        return jsonResponse({ ...makeListResponse(), page: 1, page_size: 48, has_more: false });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId } = renderWithProviders(<MoviesScreen />, client);
    await waitFor(() => expect(getByTestId("movies-list")).toBeTruthy());
    await waitFor(() => expect(movieCalls.length).toBeGreaterThan(0));
    movieCalls.length = 0;

    jest.useFakeTimers();
    try {
      fireEvent.changeText(getByTestId("movies-search"), "T");
      act(() => {
        jest.advanceTimersByTime(100);
      });
      fireEvent.changeText(getByTestId("movies-search"), "To");
      act(() => {
        jest.advanceTimersByTime(100);
      });
      fireEvent.changeText(getByTestId("movies-search"), "Totoro");
      act(() => {
        jest.advanceTimersByTime(250);
      });
      expect(movieCalls).toHaveLength(0);

      act(() => {
        jest.advanceTimersByTime(60);
      });
    } finally {
      jest.useRealTimers();
    }

    await waitFor(() => expect(movieCalls.length).toBe(1));
    expect(movieCalls[0]).toContain("q=Totoro");
    expect(movieCalls[0]).toContain("page=1");
    expect(movieCalls[0]).toContain("page_size=48");
  });

  it("loads page 1 initially and fetches page 2 on FlashList endReached", async () => {
    const movieCalls: string[] = [];
    const page1Items = Array.from({ length: 48 }, (_, i) => ({
      ...SAMPLE_MOVIE,
      id: i + 1,
      title: `Movie ${i + 1}`,
    }));
    const page2Items = [
      { ...SAMPLE_MOVIE, id: 49, title: "Movie 49" },
      { ...SAMPLE_MOVIE, id: 50, title: "Movie 50" },
    ];
    const config: MovieConfig = {
      root_path: "D:/Movies",
      has_tmdb_key: false,
      tmdb_enabled: false,
      last_scanned_at: "2026-12-30T10:00:00Z",
    };

    const client = makeMockClient(async (url) => {
      if (url.includes("/windows/movies/config/")) return jsonResponse(config);
      if (url.includes("/windows/movies/")) {
        movieCalls.push(url);
        if (url.includes("page=2")) {
          return jsonResponse({
            ...makeListResponse(page2Items),
            total: 50,
            page: 2,
            page_size: 48,
            has_more: false,
          });
        }
        return jsonResponse({
          ...makeListResponse(page1Items),
          total: 50,
          page: 1,
          page_size: 48,
          has_more: true,
        });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(<MoviesScreen />, client);
    await waitFor(() => expect(getByTestId("movies-card-1")).toBeTruthy());
    expect(queryByTestId("movies-card-49")).toBeNull();
    expect(movieCalls).toHaveLength(1);
    expect(movieCalls[0]).toContain("page=1");
    expect(movieCalls[0]).toContain("page_size=48");

    fireEvent(getByTestId("movies-list"), "endReached");
    await waitFor(() => expect(getByTestId("movies-card-49")).toBeTruthy());
    expect(getByTestId("movies-card-50")).toBeTruthy();
    expect(getByTestId("movies-card-1")).toBeTruthy();
    expect(movieCalls.some((c) => c.includes("page=2") && c.includes("page_size=48"))).toBe(true);
  });

  it("shows preserved-index notice when scan reports incomplete or skipped_prune", async () => {
    const config: MovieConfig = {
      root_path: "D:/Movies",
      has_tmdb_key: false,
      tmdb_enabled: false,
      last_scanned_at: "2026-12-30T10:00:00Z",
    };

    const client = makeMockClient(async (url) => {
      if (url.includes("/windows/movies/config/")) return jsonResponse(config);
      if (url.includes("/windows/movies/scan/")) {
        return jsonResponse({
          scanned: 5,
          added: 1,
          updated: 0,
          removed: 0,
          incomplete: true,
          skipped_prune: true,
        });
      }
      if (url.includes("/windows/movies/")) {
        return jsonResponse({ ...makeListResponse(), page: 1, page_size: 48, has_more: false });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, getByText } = renderWithProviders(<MoviesScreen />, client);
    await waitFor(() => expect(getByTestId("movies-card-1")).toBeTruthy());

    fireEvent.press(getByTestId("movies-scan-btn"));
    await waitFor(() => expect(getByTestId("movies-scan-notice")).toBeTruthy());
    expect(getByText(/existing movie index and watch progress were kept/i)).toBeTruthy();
  });
});
