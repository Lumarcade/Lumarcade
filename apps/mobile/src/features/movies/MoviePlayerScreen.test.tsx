import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { useVideoPlayer } from "expo-video";
import type { MovieItem } from "@librephotos/api-client";
import { MoviePlayerScreen } from "./MoviePlayerScreen";
import { parseWebVtt } from "./movieUrls";
import { jsonResponse, makeMockClient, mockRouter, renderWithProviders } from "@/test/test-utils";
import { useSettingsStore } from "@/stores/settings";
import { tokenStorage } from "@/lib/tokenStorage";

type MockPlayer = {
  loop: boolean;
  muted: boolean;
  playbackRate: number;
  currentTime: number;
  duration: number;
  play: jest.Mock;
  pause: jest.Mock;
  addListener: jest.Mock;
};

type VideoSourceArg = {
  uri?: string;
  headers?: Record<string, string>;
};

const MOVIE: MovieItem = {
  id: 42,
  title: "Blade Runner",
  rel_dir: "Sci-Fi",
  file_name: "blade_runner.mp4",
  duration_sec: 7200,
  width: 1920,
  height: 1080,
  file_size: 1024 * 1024 * 900,
  has_poster: true,
  subtitles: [{ index: 0, label: "中文", ext: ".srt" }],
  tmdb_id: 78,
  overview: "Neo-noir classic.",
  rating: 8.1,
  release_year: 1982,
  genres: ["Sci-Fi"],
  position_sec: 120,
  last_watched_at: "2026-12-30T10:00:00Z",
};

describe("MoviePlayerScreen", () => {
  const router = mockRouter();
  let intervalCallbacks: (() => void)[];
  let mockPlayer: MockPlayer;
  let capturedSources: VideoSourceArg[];

  beforeEach(() => {
    intervalCallbacks = [];
    capturedSources = [];
    jest.clearAllMocks();
    useSettingsStore.setState({ serverUrl: "https://test.local" });
    jest.spyOn(tokenStorage, "getAccessToken").mockResolvedValue("stream-jwt");

    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    const fakeId = realSetInterval(() => {}, 60_000);
    realClearInterval(fakeId);
    const intervalSpy: jest.SpyInstance = jest.spyOn(globalThis, "setInterval");
    intervalSpy.mockImplementation((cb: () => void, ms?: number) => {
      if (ms === 10_000) {
        intervalCallbacks.push(cb);
        return fakeId;
      }
      return realSetInterval(cb, ms);
    });
    const clearSpy: jest.SpyInstance = jest.spyOn(globalThis, "clearInterval");
    clearSpy.mockImplementation((id?: ReturnType<typeof setInterval>) => {
      if (id === fakeId) return;
      realClearInterval(id);
    });

    mockPlayer = {
      loop: false,
      muted: false,
      playbackRate: 1,
      currentTime: 0,
      duration: 7200,
      play: jest.fn(),
      pause: jest.fn(),
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    };

    jest.mocked(useVideoPlayer).mockImplementation((source, setup) => {
      if (source && typeof source === "object" && "uri" in source) {
        capturedSources.push({
          uri: typeof source.uri === "string" ? source.uri : undefined,
          headers: source.headers,
        });
      }
      if (typeof setup === "function") {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
        setup(mockPlayer as unknown as Parameters<typeof setup>[0]);
      }
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      return mockPlayer as unknown as ReturnType<typeof useVideoPlayer>;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("parses valid WebVTT cues and ignores malformed payloads", () => {
    expect(parseWebVtt("WEBVTT\n\n00:00:01.000 --> 00:00:04.500\nHello <i>world</i>\n")).toEqual([
      { start: 1, end: 4.5, text: "Hello world" },
    ]);
    expect(parseWebVtt("garbage")).toEqual([]);
  });

  it("streams with auth headers, resumes position, reports progress, toggles speed/mute, and handles subtitles gracefully", async () => {
    const progressPayloads: { position_sec?: number; duration_sec?: number }[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => new Response("not-valid-vtt", { status: 200 })) as typeof fetch;

    const client = makeMockClient(async (url, init) => {
      if (url.includes("/windows/movies/42/progress/")) {
        const raw: unknown = JSON.parse(String(init?.body ?? "{}"));
        if (typeof raw === "object" && raw !== null) {
          progressPayloads.push(raw);
        }
        return jsonResponse({ id: 42, position_sec: 150, duration_sec: 7200 });
      }
      if (url.includes("/windows/movies/42/")) {
        return jsonResponse(MOVIE);
      }
      return jsonResponse({}, 404);
    });

    try {
      const { getByTestId, unmount } = renderWithProviders(<MoviePlayerScreen movieId={42} />, client);

      await waitFor(() => expect(getByTestId("movie-player-video")).toBeTruthy());

      // Wait for async access token to hydrate so video player headers include Bearer token
      await waitFor(() => {
        const latest = capturedSources[capturedSources.length - 1];
        expect(latest?.headers).toEqual({ Authorization: "Bearer stream-jwt" });
      });

      const lastSource = capturedSources[capturedSources.length - 1];
      expect(lastSource?.uri).toBe("https://test.local/api/windows/movies/42/stream/");
      expect(lastSource?.headers).toEqual({ Authorization: "Bearer stream-jwt" });
      expect(mockPlayer.currentTime).toBe(120);
      expect(mockPlayer.play).toHaveBeenCalled();

      // Cycle speed: 1 -> 1.25
      fireEvent.press(getByTestId("movie-player-speed"));
      expect(mockPlayer.playbackRate).toBe(1.25);

      // Toggle mute
      fireEvent.press(getByTestId("movie-player-mute"));
      expect(mockPlayer.muted).toBe(true);

      // Subtitle fallback without crash
      fireEvent.press(getByTestId("movie-player-subtitles"));
      await waitFor(() => expect(getByTestId("movie-subtitle-0")).toBeTruthy());
      fireEvent.press(getByTestId("movie-subtitle-0"));
      await waitFor(() => expect(getByTestId("movie-subtitle-notice")).toBeTruthy());

      // Periodic progress reporting
      mockPlayer.currentTime = 185;
      act(() => {
        for (const cb of intervalCallbacks) cb();
      });
      await waitFor(() => expect(progressPayloads.some((p) => p.position_sec === 185)).toBe(true));

      // Close & unmount report
      mockPlayer.currentTime = 210;
      fireEvent.press(getByTestId("movie-player-close"));
      expect(router.back).toHaveBeenCalled();
      unmount();
      await waitFor(() => expect(progressPayloads.some((p) => p.position_sec === 210)).toBe(true));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
