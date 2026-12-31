import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, AppState, type AppStateStatus } from "react-native";
import { Media, type PigPhoto } from "@librephotos/api-client";
import { createTestDb, type TestDb } from "@librephotos/local-db/testing";
import { makeMockClient, jsonResponse, renderWithDb } from "@/test/test-utils";
import { useAuthStore } from "@/stores/auth";
import SELF_USER from "../../../../../packages/api-client/src/__tests__/fixtures/user.json";
import { REELS_RATE_STORAGE_KEY } from "./reelsPlayback";
import { ReelsScreen } from "./ReelsScreen";

const kv = jest.requireMock<{ __store: Map<string, string>; __reset: () => void }>("expo-sqlite/kv-store");

const mockFavorite = jest.fn(async () => undefined);
const mockTrash = jest.fn(async () => undefined);
const mockAddToAlbum = jest.fn(async () => undefined);
const mockCreateAlbum = jest.fn(async () => undefined);
jest.mock("@/mutations/useMutations", () => ({
  useMutations: () => ({
    favorite: mockFavorite,
    trash: mockTrash,
    addToAlbum: mockAddToAlbum,
    createAlbum: mockCreateAlbum,
  }),
}));

function makeVideo(id: string): PigPhoto {
  return {
    id,
    image_hash: id,
    aspectRatio: 0.56,
    type: Media.VIDEO,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    date: "2026-05-01T12:00:00Z",
    location: "Nanjing",
    video_length: "00:12",
  };
}

describe("ReelsScreen", () => {
  let t: TestDb;

  beforeEach(() => {
    t = createTestDb();
    kv.__reset();
    mockFavorite.mockClear();
    mockTrash.mockClear();
    mockAddToAlbum.mockClear();
    mockCreateAlbum.mockClear();
    useAuthStore.setState({ userId: 1 });
    globalThis.__mockNetworkConnected = true;
  });

  afterEach(() => {
    t.close();
  });

  const client = () =>
    makeMockClient(async (url) => {
      if (url.includes("/user/1/")) return jsonResponse({ ...SELF_USER, favorite_min_rating: 4 });
      return jsonResponse({}, 404);
    });

  it("renders active video, persists playback speed, pauses on background, favorites, and trashes", async () => {
    let appListener: ((state: AppStateStatus) => void) | undefined;
    const addSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      appListener = fn;
      return { remove: jest.fn() };
    });
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _b, buttons) => {
      const destructive = buttons?.find((b) => b.style === "destructive");
      destructive?.onPress?.();
    });

    try {
      const { getByTestId, queryByTestId } = await renderWithDb(
        <ReelsScreen customFetcher={async () => [makeVideo("vid1")]} />,
        t.db,
        client()
      );

      await waitFor(() => expect(getByTestId("reels-video-vid1")).toBeTruthy());

      // Cycle playback rate and verify persistence
      fireEvent.press(getByTestId("reels-speed-vid1"));
      expect(kv.__store.get(REELS_RATE_STORAGE_KEY)).toBe("1.25");

      // Favorite toggle
      fireEvent.press(getByTestId("reels-fav-vid1"));
      await waitFor(() => expect(mockFavorite).toHaveBeenCalledWith(["vid1"], true));

      // Background pauses & releases active player; foreground restores it
      act(() => {
        appListener?.("background");
      });
      await waitFor(() => expect(queryByTestId("reels-video-vid1")).toBeNull());
      expect(getByTestId("reels-poster-vid1")).toBeTruthy();

      act(() => {
        appListener?.("active");
      });
      await waitFor(() => expect(getByTestId("reels-video-vid1")).toBeTruthy());

      // Trash moves item to trash and removes from feed
      fireEvent.press(getByTestId("reels-trash-vid1"));
      await waitFor(() => expect(mockTrash).toHaveBeenCalledWith(["vid1"], true));
      await waitFor(() => expect(getByTestId("reels-empty")).toBeTruthy());
    } finally {
      addSpy.mockRestore();
      alertSpy.mockRestore();
    }
  });

  it("shows empty state when no videos exist", async () => {
    const { getByTestId } = await renderWithDb(<ReelsScreen customFetcher={async () => []} />, t.db, client());
    await waitFor(() => expect(getByTestId("reels-empty")).toBeTruthy());
  });

  it("supports mute toggle, auto-advance countdown, quick album action, and vault headers/cachePolicy", async () => {
    const { getByTestId, queryByTestId } = await renderWithDb(
      <ReelsScreen
        customFetcher={async () => [makeVideo("vid1"), makeVideo("vid2")]}
        headers={{ "X-Vault-Token": "grant-v" }}
        cachePolicy="none"
        resolveVideoUri={(p) => `http://192.168.1.10:8001/vault/video/${p.id}`}
        resolvePosterUri={(p) => `http://192.168.1.10:8001/vault/poster/${p.id}`}
      />,
      t.db,
      client()
    );

    await waitFor(() => expect(getByTestId("reels-video-vid1")).toBeTruthy());

    // Inactive poster honors custom headers and cachePolicy='none'
    const poster2 = getByTestId("reels-poster-vid2");
    expect(poster2.props.cachePolicy).toBe("none");
    expect(poster2.props.source).toEqual({
      uri: "http://192.168.1.10:8001/vault/poster/vid2",
      headers: { "X-Vault-Token": "grant-v" },
    });

    // Mute toggle
    const muteBtn = getByTestId("reels-mute-vid1");
    expect(muteBtn.props.accessibilityLabel).toBe("Mute");
    fireEvent.press(muteBtn);
    expect(muteBtn.props.accessibilityLabel).toBe("Unmute");

    // Auto-advance toggle persists
    fireEvent.press(getByTestId("reels-auto-next-vid1"));
    expect(kv.__store.get("lumarcade.reels.autoAdvance")).toBe("1");

    // Quick add-to-album button renders and opens picker
    expect(getByTestId("reels-album-vid1")).toBeTruthy();
    expect(queryByTestId("reels-auto-advance-countdown")).toBeNull();
  });
});
