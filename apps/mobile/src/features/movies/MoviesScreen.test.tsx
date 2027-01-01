import { fireEvent, waitFor } from "@testing-library/react-native";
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
    await waitFor(() => expect(calls.some((c) => c.includes("q=Totoro"))).toBe(true));

    fireEvent.press(getByTestId("movies-scan-btn"));
    await waitFor(() => expect(getByTestId("movies-scan-notice")).toBeTruthy());
    expect(getByText(/Scan complete/)).toBeTruthy();
    expect(calls.some((c) => c.startsWith("POST ") && c.includes("/windows/movies/scan/"))).toBe(true);
    // Verify strictly isolated from private space endpoints
    expect(calls.some((c) => c.includes("/vault/"))).toBe(false);
  });
});
