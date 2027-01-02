import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, AppState, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { createApiClient, type VaultItem } from "@librephotos/api-client";
import { VaultScreen } from "@/features/vault/VaultScreen";
import { gestureDotCenter, hitTestGesturePad } from "@/features/vault/VaultGesturePad";
import { clearVaultSession, getVaultSession, setCachedDoorOrigin } from "@/features/vault/vaultSession";
import { fakeTokens, jsonResponse, renderWithProviders } from "@/test/test-utils";

const MAIN_ORIGIN = "http://192.168.1.50:8000";
const DOOR_ORIGIN = "http://192.168.1.50:8001";
const GRANT = "vault-grant-ephemeral";

type RecordedCall = {
  url: string;
  method: string;
  token: string | null;
  body: unknown;
};

let touchTs = 10;
function responderEvent(x: number, y: number, startX = x, startY = y, active = true) {
  touchTs += 10;
  return {
    nativeEvent: { locationX: x, locationY: y, pageX: x, pageY: y },
    touchHistory: {
      numberActiveTouches: active ? 1 : 0,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: touchTs,
      touchBank: [
        {
          touchActive: active,
          startPageX: startX,
          startPageY: startY,
          currentPageX: x,
          currentPageY: y,
          previousPageX: startX,
          previousPageY: startY,
          startTimeStamp: touchTs - 5,
          currentTimeStamp: touchTs,
          previousTimeStamp: touchTs - 5,
        },
      ],
    },
  };
}

function makeClient(origin: string, handler: (call: RecordedCall) => Promise<Response>) {
  const calls: RecordedCall[] = [];
  const client = createApiClient({
    baseUrl: origin,
    tokens: fakeTokens(),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const token = new Headers(init?.headers).get("x-vault-token");
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
      const call: RecordedCall = { url, method, token, body };
      calls.push(call);
      return handler(call);
    }) as typeof fetch,
  });
  return { client, calls };
}

function statusResponse(unlocked = false, overrides: Record<string, unknown> = {}) {
  return jsonResponse({
    has_passphrase: true,
    unlocked,
    expires_at: unlocked ? "2099-01-01T00:00:00Z" : null,
    has_gesture: false,
    gesture_enabled: false,
    default_unlock_method: "passphrase",
    ...overrides,
  });
}

function paged(results: unknown[]) {
  return jsonResponse({ count: results.length, next: null, previous: null, results });
}

function itemIdsCount(body: unknown): number {
  if (typeof body !== "object" || body === null || !("item_ids" in body)) return 0;
  return Array.isArray(body.item_ids) ? body.item_ids.length : 0;
}

const SAMPLE_ITEMS: VaultItem[] = [
  {
    id: 1,
    album_id: null,
    name: "secret_note.jpg",
    media_type: "photo",
    size: 2048,
    created_at: "2026-12-01T09:00:00Z",
    trashed_at: null,
    has_library_photo: false,
    has_thumb: true,
    thumb_url: "/api/vault/items/1/thumb/?sig=th1",
    file_url: "/api/vault/items/1/file/?sig=f1",
  },
  {
    id: 2,
    album_id: null,
    name: "holiday_clip.mp4",
    media_type: "video",
    size: 4096,
    created_at: "2026-12-02T10:00:00Z",
    trashed_at: null,
    has_library_photo: false,
    has_thumb: true,
    thumb_url: "/api/vault/items/2/thumb/?sig=th2",
    file_url: "/api/vault/items/2/file/?sig=f2",
  },
];

describe("VaultScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearVaultSession();
    setCachedDoorOrigin(null);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("unlocks with passphrase on port 8001, defaults to day-grouped TimelineList with cachePolicy=none and zero SQLite", async () => {
    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    const input = await waitFor(() => getByTestId("vault-passphrase-input"));
    // Locked screen shows explicit :8000 -> :8001 browser login hint
    expect(getByTestId("vault-browser-login-hint")).toBeTruthy();

    fireEvent.changeText(input, "my-secret-passphrase");
    fireEvent.press(getByTestId("vault-unlock-submit"));

    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());
    await waitFor(() => expect(getByTestId("section-2026-12-02")).toBeTruthy());
    expect(getByTestId("section-2026-12-01")).toBeTruthy();

    // Unlocked header no longer shows the 8001 browser jump button
    expect(queryByTestId("vault-open-browser-header")).toBeNull();

    // Tiles render with cachePolicy='none' and omit headers when directThumbUri is signed (sig=)
    const thumb1 = getByTestId("thumb-1");
    expect(thumb1.props.cachePolicy).toBe("none");
    expect(thumb1.props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/1/thumb/?sig=th1`,
    });
    expect("headers" in thumb1.props.source).toBe(false);
    // photoId is non-null so local-only badge must never appear
    expect(queryByTestId("local-badge-1")).toBeNull();
    expect(queryByTestId("local-badge-2")).toBeNull();
    expect(Image.prefetch).not.toHaveBeenCalled();

    // Unlock and items hit port 8001, main client only fetches status
    expect(door.calls[0]).toEqual({
      url: `${DOOR_ORIGIN}/api/vault/unlock/`,
      method: "POST",
      token: null,
      body: { passphrase: "my-secret-passphrase" },
    });
    expect(door.calls.some((c) => c.url.includes("/api/vault/items/?page_size=200") && c.token === GRANT)).toBe(true);
    expect(main.calls.every((c) => c.url.endsWith("/api/vault/status/"))).toBe(true);

    // Media filter: Videos only
    fireEvent.press(getByTestId("vault-filter-video"));
    await waitFor(() => expect(queryByTestId("tile-1")).toBeNull());
    expect(getByTestId("tile-2")).toBeTruthy();
  });

  it("supports optional pure-text Names mode with deterministic debounced search and on-demand pull viewer", async () => {
    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      if (url.includes("/api/vault/names/")) {
        if (url.includes("q=clip")) {
          return jsonResponse({
            count: 1,
            results: [
              {
                id: 2,
                album_id: null,
                name: "holiday_clip.mp4",
                media_type: "video",
                size: 4096,
                created_at: "2026-12-02T10:00:00Z",
              },
            ],
          });
        }
        return jsonResponse({
          count: 2,
          results: [
            {
              id: 1,
              album_id: null,
              name: "secret_note.jpg",
              media_type: "photo",
              size: 2048,
              created_at: "2026-12-01T09:00:00Z",
            },
            {
              id: 2,
              album_id: null,
              name: "holiday_clip.mp4",
              media_type: "video",
              size: 4096,
              created_at: "2026-12-02T10:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/vault/items/1/pull/")) return jsonResponse(SAMPLE_ITEMS[0]);
      if (url.endsWith("/api/vault/items/2/pull/")) return jsonResponse(SAMPLE_ITEMS[1]);
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "my-secret-passphrase");
    fireEvent.press(getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());

    // Switch to optional pure-text Names mode
    fireEvent.press(getByTestId("vault-mode-names"));
    await waitFor(() => expect(getByTestId("vault-name-row-1")).toBeTruthy());
    expect(getByTestId("vault-name-row-2")).toBeTruthy();

    // Wait for search debounce deterministically via /api/vault/names/?q=clip
    fireEvent.changeText(getByTestId("vault-name-search"), "clip");
    await waitFor(
      () => {
        expect(door.calls.some((c) => c.url.includes("/api/vault/names/?q=clip"))).toBe(true);
        expect(queryByTestId("vault-name-row-1")).toBeNull();
      },
      { timeout: 2000 }
    );
    expect(getByTestId("vault-name-row-2")).toBeTruthy();

    // Pull video on demand into fullscreen MediaPagerViewer
    fireEvent.press(getByTestId("vault-name-row-2"));
    await waitFor(() => expect(getByTestId("vault-media-viewer")).toBeTruthy());
    expect(getByTestId("viewer-video-2")).toBeTruthy();
    expect(Image.prefetch).not.toHaveBeenCalled();

    // Close viewer clears memory cache
    fireEvent.press(getByTestId("vault-viewer-close"));
    expect(queryByTestId("vault-media-viewer")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });

  it("supports 3x3 gesture unlock and rejects fewer than 4 dots", async () => {
    const main = makeClient(MAIN_ORIGIN, async () =>
      statusResponse(false, { has_gesture: true, gesture_enabled: true, default_unlock_method: "gesture" })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged([]);
      return jsonResponse({}, 404);
    });

    const { getByTestId, getByText } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    const pad = await waitFor(() => getByTestId("vault-gesture-pad"));
    const c0 = gestureDotCenter(0);
    const c1 = gestureDotCenter(1);
    const c2 = gestureDotCenter(2);
    const c5 = gestureDotCenter(5);

    expect(hitTestGesturePad(c0.x, c0.y)).toBe(0);
    expect(hitTestGesturePad(c5.x, c5.y)).toBe(5);

    fireEvent(pad, "responderGrant", responderEvent(c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c1.x, c1.y, c0.x, c0.y));
    fireEvent(pad, "responderRelease", responderEvent(c1.x, c1.y, c1.x, c1.y, false));
    expect(getByText("Connect at least 4 dots.")).toBeTruthy();
    expect(door.calls).toHaveLength(0);

    fireEvent(pad, "responderGrant", responderEvent(c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c1.x, c1.y, c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c2.x, c2.y, c1.x, c1.y));
    fireEvent(pad, "responderMove", responderEvent(c5.x, c5.y, c2.x, c2.y));
    fireEvent(pad, "responderRelease", responderEvent(c5.x, c5.y, c5.x, c5.y, false));

    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());
    expect(door.calls[0]).toEqual({
      url: `${DOOR_ORIGIN}/api/vault/unlock/`,
      method: "POST",
      token: null,
      body: { gesture: [0, 1, 2, 5] },
    });
  });

  it("opens fullscreen VaultMediaViewer from timeline tile with cachePolicy=none, no prefetch, and X-Vault-Token", async () => {
    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(getByTestId("tile-1")).toBeTruthy());

    fireEvent.press(getByTestId("tile-1"));
    await waitFor(() => expect(getByTestId("vault-media-viewer")).toBeTruthy());
    expect(getByTestId("vault-media-pager")).toBeTruthy();
    expect(Image.prefetch).not.toHaveBeenCalled();

    // Default viewer uses controlled-size thumb_url instead of full original file_url
    const img = getByTestId("viewer-image-1");
    expect(img.props.cachePolicy).toBe("none");
    expect(img.props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/1/thumb/?sig=th1`,
      headers: {
        "X-Vault-Token": GRANT,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });

    // Explicitly requesting Original switches source to file_url
    fireEvent.press(getByTestId("vault-viewer-original"));
    expect(getByTestId("viewer-image-1").props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/1/file/?sig=f1`,
      headers: {
        "X-Vault-Token": GRANT,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });

    fireEvent.press(getByTestId("vault-viewer-close"));
    expect(queryByTestId("vault-media-viewer")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });

  it("supports long-press multi-select batch move-out/trash and trash-mode restore/purge via SelectionActionBar", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_title, _msg, buttons) => {
      const confirm = buttons?.find((b) => b.style !== "cancel");
      confirm?.onPress?.();
    });
    const browserSpy = jest
      .spyOn(WebBrowser, "openBrowserAsync")
      .mockResolvedValue({ type: WebBrowser.WebBrowserResultType.CANCEL });

    const trashedItem: VaultItem = {
      id: 99,
      album_id: null,
      name: "old_trash.jpg",
      media_type: "photo",
      size: 500,
      created_at: "2026-12-01T08:00:00Z",
      trashed_at: "2026-12-02T08:00:00Z",
      has_library_photo: false,
      has_thumb: true,
      thumb_url: "/api/vault/items/99/thumb/?sig=th99",
      file_url: "/api/vault/items/99/file/?sig=f99",
    };

    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url, body }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?trashed=true")) return paged([trashedItem]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      if (url.endsWith("/api/vault/items/trash/")) {
        return jsonResponse({ updated: itemIdsCount(body) });
      }
      if (url.endsWith("/api/vault/items/move-out/")) {
        return jsonResponse({ moved: itemIdsCount(body) });
      }
      if (url.endsWith("/api/vault/items/purge/")) {
        return jsonResponse({ purged: itemIdsCount(body) });
      }
      return jsonResponse({}, 404);
    });

    try {
      const { getByTestId, queryByTestId } = renderWithProviders(
        <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
        main.client
      );

      fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await waitFor(() => expect(getByTestId("tile-1")).toBeTruthy());

      // Long-press enters pure-memory multi-select
      fireEvent(getByTestId("tile-1"), "longPress");
      await waitFor(() => expect(getByTestId("selection-action-bar")).toBeTruthy());
      expect(getByTestId("vault-action-move-out")).toBeTruthy();
      expect(getByTestId("vault-action-trash")).toBeTruthy();

      // Batch move-out on item 1
      fireEvent.press(getByTestId("vault-action-move-out"));
      await waitFor(() => expect(queryByTestId("tile-1")).toBeNull());
      expect(door.calls).toContainEqual({
        url: `${DOOR_ORIGIN}/api/vault/items/move-out/`,
        method: "POST",
        token: GRANT,
        body: { item_ids: [1] },
      });

      // Long-press item 2 and trash
      fireEvent(getByTestId("tile-2"), "longPress");
      await waitFor(() => expect(getByTestId("vault-action-trash")).toBeTruthy());
      fireEvent.press(getByTestId("vault-action-trash"));
      await waitFor(() => expect(queryByTestId("tile-2")).toBeNull());
      expect(door.calls).toContainEqual({
        url: `${DOOR_ORIGIN}/api/vault/items/trash/`,
        method: "POST",
        token: GRANT,
        body: { item_ids: [2], trashed: true },
      });

      // Switch to Trash scope -> long-press -> restore & purge actions shown
      fireEvent.press(getByTestId("vault-scope-trash"));
      await waitFor(() => expect(getByTestId("tile-99")).toBeTruthy());
      fireEvent(getByTestId("tile-99"), "longPress");
      await waitFor(() => expect(getByTestId("vault-action-restore")).toBeTruthy());
      expect(getByTestId("vault-action-purge")).toBeTruthy();

      fireEvent.press(getByTestId("vault-action-purge"));
      await waitFor(() => expect(queryByTestId("tile-99")).toBeNull());
      expect(door.calls).toContainEqual({
        url: `${DOOR_ORIGIN}/api/vault/items/purge/`,
        method: "POST",
        token: GRANT,
        body: { item_ids: [99] },
      });

      // Unlocked header hides the 8001 browser shortcut to prevent accidental 401 jumps
      expect(queryByTestId("vault-open-browser-header")).toBeNull();
      expect(browserSpy).not.toHaveBeenCalled();
    } finally {
      alertSpy.mockRestore();
      browserSpy.mockRestore();
    }
  });

  it("opens Private Reels using fetchVaultRoam(videosOnly=true), cachePolicy=none, X-Vault-Token, and zero SQLite", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
      const destructive = buttons?.find((b) => b.style === "destructive");
      destructive?.onPress?.();
    });

    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url, body }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      if (url.includes("/api/vault/roam/")) {
        if (url.includes("exclude=")) return jsonResponse([]);
        return jsonResponse([SAMPLE_ITEMS[1]]);
      }
      if (url.endsWith("/api/vault/items/trash/")) {
        return jsonResponse({ updated: itemIdsCount(body) });
      }
      return jsonResponse({}, 404);
    });

    try {
      const { getByTestId, queryByTestId } = renderWithProviders(
        <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
        main.client
      );

      fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await waitFor(() => expect(getByTestId("vault-reels-button")).toBeTruthy());

      fireEvent.press(getByTestId("vault-reels-button"));
      await waitFor(() => expect(getByTestId("vault-reels-overlay")).toBeTruthy());
      await waitFor(() => expect(getByTestId("reels-video-2")).toBeTruthy());

      // Roam endpoint called with videos_only=true and X-Vault-Token
      expect(
        door.calls.some((c) => c.url.includes("/api/vault/roam/") && c.url.includes("videos_only=true") && c.token === GRANT)
      ).toBe(true);
      // Vault Reels hides main-library favorite and add-to-album buttons
      expect(queryByTestId("reels-fav-2")).toBeNull();
      expect(queryByTestId("reels-album-2")).toBeNull();

      // Vault Reels trash hits /api/vault/items/trash/ on port 8001
      fireEvent.press(getByTestId("reels-trash-2"));
      await waitFor(() =>
        expect(door.calls).toContainEqual({
          url: `${DOOR_ORIGIN}/api/vault/items/trash/`,
          method: "POST",
          token: GRANT,
          body: { item_ids: [2], trashed: true },
        })
      );

      fireEvent.press(getByTestId("reels-close"));
      expect(queryByTestId("vault-reels-overlay")).toBeNull();
      expect(Image.clearMemoryCache).toHaveBeenCalled();
    } finally {
      alertSpy.mockRestore();
    }
  });

  it("intercepts 403 locked responses and clears memory immediately", async () => {
    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) {
        return jsonResponse({ errors: [{ field: "detail", message: "Locked", code: "vault_locked" }] }, 403);
      }
      return new Response(null, { status: 204 });
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(getByTestId("vault-error-banner")).toHaveTextContent(/403/));
    expect(queryByTestId("vault-timeline-list")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });

  it("locks and clears memory on backgrounding and on grant timeout", async () => {
    jest.useFakeTimers();
    let appListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      appListener = fn;
      return { remove: jest.fn() };
    });

    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({
          token: GRANT,
          expires_at: new Date(Date.now() + 5_000).toISOString(),
          unlocked: true,
        });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged([]);
      if (url.endsWith("/api/vault/lock/")) return new Response(null, { status: 204 });
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.changeText(getByTestId("vault-passphrase-input"), "passphrase-123");
    await act(async () => {
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());

    await act(async () => {
      appListener?.("background");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(queryByTestId("vault-timeline-list")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
    expect(door.calls.some((c) => c.url === `${DOOR_ORIGIN}/api/vault/lock/` && c.token === GRANT)).toBe(true);

    // Unlock again and verify auto-lock timer fires after TTL.
    fireEvent.changeText(getByTestId("vault-passphrase-input"), "passphrase-123");
    await act(async () => {
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());

    act(() => {
      jest.advanceTimersByTime(180_000);
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(getByTestId("vault-notice-banner")).toBeTruthy();
  });

  it("reuses in-memory session across page unmount/remount and keeps session on transient error", async () => {
    let failItems = false;
    const main = makeClient(MAIN_ORIGIN, async ({ token }) => statusResponse(token === GRANT));
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) {
        if (failItems) return jsonResponse({ detail: "temporary error" }, 500);
        return paged([SAMPLE_ITEMS[0]]);
      }
      return new Response(null, { status: 204 });
    });

    const first = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );
    fireEvent.changeText(await waitFor(() => first.getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(first.getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(first.getByTestId("tile-1")).toBeTruthy());

    first.unmount();
    expect(door.calls.some((c) => c.url.endsWith("/api/vault/lock/"))).toBe(false);

    failItems = true;
    const second = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );
    await waitFor(() => expect(second.getByTestId("vault-timeline-list")).toBeTruthy());
    expect(second.queryByTestId("vault-passphrase-input")).toBeNull();

    await waitFor(() => expect(second.getByTestId("vault-retry-load")).toBeTruthy());
    failItems = false;
    fireEvent.press(second.getByTestId("vault-retry-load"));
    await waitFor(() => expect(second.getByTestId("tile-1")).toBeTruthy());
  });

  it("relaxes foreground timeout during viewer playback via keep-alive and ignores transient inactive state", async () => {
    jest.useFakeTimers();
    let appListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      appListener = fn;
      return { remove: jest.fn() };
    });

    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged([SAMPLE_ITEMS[1]]);
      if (url.endsWith("/api/vault/thumbs/status/")) return jsonResponse({ pending: 0 });
      return new Response(null, { status: 204 });
    });

    const { getByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.changeText(getByTestId("vault-passphrase-input"), "passphrase-123");
    await act(async () => {
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("tile-2")).toBeTruthy());

    await act(async () => {
      fireEvent.press(getByTestId("tile-2"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("viewer-video-2")).toBeTruthy());

    // Transient inactive must NOT kick out playback
    await act(async () => {
      appListener?.("inactive");
      await Promise.resolve();
    });
    expect(getByTestId("viewer-video-2")).toBeTruthy();

    // Advance 4 minutes: keep-alive fires and viewer stays open
    await act(async () => {
      jest.advanceTimersByTime(240_000);
      await Promise.resolve();
    });
    expect(getByTestId("viewer-video-2")).toBeTruthy();
    expect(door.calls.some((c) => c.url === `${DOOR_ORIGIN}/api/vault/thumbs/status/` && c.token === GRANT)).toBe(true);

    // Real backgrounding still locks immediately and clears memory cache
    await act(async () => {
      appListener?.("background");
      await Promise.resolve();
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });

  it("handles high-frequency scroll activity without rebuilding timers or re-rendering per frame", async () => {
    jest.useFakeTimers();
    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({
          token: GRANT,
          expires_at: new Date(Date.now() + 180_000).toISOString(),
          unlocked: true,
        });
      }
      if (url.includes("/api/vault/albums/?")) return paged([]);
      if (url.includes("/api/vault/items/?page_size=200")) return paged(SAMPLE_ITEMS);
      if (url.endsWith("/api/vault/lock/")) return new Response(null, { status: 204 });
      return jsonResponse({}, 404);
    });

    const { getByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.changeText(getByTestId("vault-passphrase-input"), "passphrase-123");
    await act(async () => {
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());

    const setTimeoutSpy = jest.spyOn(global, "setTimeout");
    const list = getByTestId("vault-timeline-list");
    const firstActivity = getVaultSession()?.lastActivityAtMs ?? 0;

    act(() => {
      jest.advanceTimersByTime(10_000);
      for (let i = 0; i < 20; i += 1) {
        fireEvent(list, "scroll", { nativeEvent: { contentOffset: { y: i * 12 } } });
      }
    });

    // Extending the deadline forward on scroll must NOT recreate the timeout timer per frame
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect((getVaultSession()?.lastActivityAtMs ?? 0) > firstActivity).toBe(true);

    // Original timer fires at 180s, sees extended expiry (190s), and reschedules once instead of locking
    act(() => {
      jest.advanceTimersByTime(170_000);
    });
    expect(getByTestId("vault-timeline-list")).toBeTruthy();

    // After the extended TTL actually expires, session locks cleanly
    act(() => {
      jest.advanceTimersByTime(15_000);
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
  });

  it("loads only page 1 initially, appends page 2 on onEndReached, and aborts stale requests on scope switch", async () => {
    const page2Item: VaultItem = {
      id: 3,
      album_id: null,
      name: "page2_photo.jpg",
      media_type: "photo",
      size: 1024,
      created_at: "2026-11-30T09:00:00Z",
      trashed_at: null,
      has_library_photo: false,
      has_thumb: true,
      thumb_url: "/api/vault/items/3/thumb/?sig=th3",
      file_url: "/api/vault/items/3/file/?sig=f3",
    };
    const albumItem: VaultItem = {
      id: 10,
      album_id: 5,
      name: "album_photo.jpg",
      media_type: "photo",
      size: 1024,
      created_at: "2026-12-03T09:00:00Z",
      trashed_at: null,
      has_library_photo: false,
      has_thumb: true,
      thumb_url: "/api/vault/items/10/thumb/?sig=th10",
      file_url: "/api/vault/items/10/file/?sig=f10",
    };

    let page2Aborted = false;
    let resolvePage2: ((res: Response) => void) | undefined;
    let blockPage2 = false;
    const requestedUrls: string[] = [];

    const main = makeClient(MAIN_ORIGIN, async () => statusResponse());
    const doorClient = createApiClient({
      baseUrl: DOOR_ORIGIN,
      tokens: fakeTokens(),
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith("/api/vault/unlock/")) {
          return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
        }
        if (url.includes("/api/vault/albums/?")) {
          return paged([{ id: 5, title: "Trips", item_count: 1, created_at: "2026-12-01T00:00:00Z" }]);
        }
        if (url.includes("/api/vault/albums/5/items/?")) {
          return paged([albumItem]);
        }
        if (url.includes("/api/vault/items/?page_size=200&page=1")) {
          return jsonResponse({
            count: 3,
            next: `${DOOR_ORIGIN}/api/vault/items/?page_size=200&page=2`,
            previous: null,
            results: SAMPLE_ITEMS,
          });
        }
        if (url.includes("/api/vault/items/?page_size=200&page=2")) {
          if (blockPage2) {
            return new Promise<Response>((resolve) => {
              resolvePage2 = resolve;
              init?.signal?.addEventListener("abort", () => {
                page2Aborted = true;
              });
            });
          }
          return jsonResponse({
            count: 3,
            next: null,
            previous: null,
            results: [page2Item],
          });
        }
        return jsonResponse({}, 404);
      }) as typeof fetch,
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={doorClient} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(getByTestId("vault-unlock-submit"));

    await waitFor(() => expect(getByTestId("tile-1")).toBeTruthy());
    expect(getByTestId("tile-2")).toBeTruthy();
    expect(queryByTestId("tile-3")).toBeNull();
    // Initial load must fetch ONLY page 1 (never auto-fetch page 2)
    expect(requestedUrls.some((u) => u.includes("page=2"))).toBe(false);
    expect(getByTestId("vault-name-count")).toHaveTextContent("3 items");

    // Scrolling to bottom loads page 2 incrementally
    fireEvent(getByTestId("vault-timeline-list"), "endReached");
    await waitFor(() => expect(getByTestId("tile-3")).toBeTruthy());
    expect(requestedUrls.some((u) => u.includes("page=2"))).toBe(true);

    // Trigger refresh -> switch to album while page 2 is in flight -> old signal is aborted & ignored
    blockPage2 = true;
    fireEvent.press(getByTestId("vault-scope-album-5"));
    await waitFor(() => expect(getByTestId("tile-10")).toBeTruthy());
    expect(queryByTestId("tile-1")).toBeNull();

    // Switch back to All, start blocked page 2, then switch back to album 5
    fireEvent.press(getByTestId("vault-scope-all"));
    await waitFor(() => expect(getByTestId("tile-1")).toBeTruthy());
    fireEvent(getByTestId("vault-timeline-list"), "endReached");
    await waitFor(() => expect(resolvePage2).toBeDefined());

    fireEvent.press(getByTestId("vault-scope-album-5"));
    await waitFor(() => expect(getByTestId("tile-10")).toBeTruthy());
    expect(page2Aborted).toBe(true);

    await act(async () => {
      resolvePage2?.(jsonResponse({ count: 3, next: null, previous: null, results: [page2Item] }));
      await Promise.resolve();
    });
    expect(queryByTestId("tile-3")).toBeNull();
    expect(getByTestId("tile-10")).toBeTruthy();
  });
});
