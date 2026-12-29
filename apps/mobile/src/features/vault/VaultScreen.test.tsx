import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { createApiClient } from "@librephotos/api-client";
import { VaultScreen } from "@/features/vault/VaultScreen";
import { gestureDotCenter, hitTestGesturePad } from "@/features/vault/VaultGesturePad";
import { clearVaultSession, setCachedDoorOrigin } from "@/features/vault/vaultSession";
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

  it("unlocks with passphrase on port 8001, shows pure-text names without thumbnails, and searches by query", async () => {
    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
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
                created_at: "2026-12-01T10:00:00Z",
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
              created_at: "2026-12-01T10:00:00Z",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    const input = await waitFor(() => getByTestId("vault-passphrase-input"));
    fireEvent.changeText(input, "my-secret-passphrase");
    fireEvent.press(getByTestId("vault-unlock-submit"));

    await waitFor(() => expect(getByTestId("vault-name-row-1")).toBeTruthy());
    expect(getByTestId("vault-name-row-2")).toBeTruthy();
    expect(queryByTestId("vault-pulled-image")).toBeNull();
    expect(queryByTestId("vault-pulled-video")).toBeNull();

    // Unlock and names list must hit port 8001, never port 8000.
    expect(door.calls[0]).toEqual({
      url: `${DOOR_ORIGIN}/api/vault/unlock/`,
      method: "POST",
      token: null,
      body: { passphrase: "my-secret-passphrase" },
    });
    expect(door.calls).toContainEqual({
      url: `${DOOR_ORIGIN}/api/vault/names/`,
      method: "GET",
      token: GRANT,
      body: null,
    });
    expect(main.calls.every((c) => c.url.endsWith("/api/vault/status/"))).toBe(true);

    // Search filters by name via /api/vault/names/?q=clip
    fireEvent.changeText(getByTestId("vault-name-search"), "clip");
    await waitFor(() => expect(queryByTestId("vault-name-row-1")).toBeNull());
    expect(getByTestId("vault-name-row-2")).toBeTruthy();
  });

  it("supports 3x3 gesture unlock and rejects fewer than 4 dots", async () => {
    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: true,
        gesture_enabled: true,
        default_unlock_method: "gesture",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/names/")) {
        return jsonResponse({ count: 0, results: [] });
      }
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

    // Short gesture (< 4 dots): shows error without calling unlock.
    fireEvent(pad, "responderGrant", responderEvent(c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c1.x, c1.y, c0.x, c0.y));
    fireEvent(pad, "responderRelease", responderEvent(c1.x, c1.y, c1.x, c1.y, false));
    expect(getByText("Connect at least 4 dots.")).toBeTruthy();
    expect(door.calls).toHaveLength(0);

    // Valid 4-dot gesture [0, 1, 2, 5]: unlocks via port 8001.
    fireEvent(pad, "responderGrant", responderEvent(c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c1.x, c1.y, c0.x, c0.y));
    fireEvent(pad, "responderMove", responderEvent(c2.x, c2.y, c1.x, c1.y));
    fireEvent(pad, "responderMove", responderEvent(c5.x, c5.y, c2.x, c2.y));
    fireEvent(pad, "responderRelease", responderEvent(c5.x, c5.y, c5.x, c5.y, false));

    await waitFor(() => expect(getByTestId("vault-name-list")).toBeTruthy());
    expect(door.calls[0]).toEqual({
      url: `${DOOR_ORIGIN}/api/vault/unlock/`,
      method: "POST",
      token: null,
      body: { gesture: [0, 1, 2, 5] },
    });
  });

  it("pulls a single photo or video on demand with cachePolicy=none and clears memory on close", async () => {
    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/names/")) {
        return jsonResponse({
          count: 2,
          results: [
            {
              id: 11,
              album_id: null,
              name: "private_photo.jpg",
              media_type: "photo",
              size: 1024,
              created_at: "2026-12-01T09:00:00Z",
            },
            {
              id: 12,
              album_id: null,
              name: "private_video.mp4",
              media_type: "video",
              size: 2048,
              created_at: "2026-12-01T10:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/vault/items/11/pull/")) {
        return jsonResponse({
          id: 11,
          album_id: null,
          name: "private_photo.jpg",
          media_type: "photo",
          size: 1024,
          created_at: "2026-12-01T09:00:00Z",
          trashed_at: null,
          has_library_photo: false,
          has_thumb: false,
          thumb_url: null,
          file_url: "/api/vault/items/11/file/?sig=sig11",
        });
      }
      if (url.endsWith("/api/vault/items/12/pull/")) {
        return jsonResponse({
          id: 12,
          album_id: null,
          name: "private_video.mp4",
          media_type: "video",
          size: 2048,
          created_at: "2026-12-01T10:00:00Z",
          trashed_at: null,
          has_library_photo: false,
          has_thumb: false,
          thumb_url: null,
          file_url: "/api/vault/items/12/file/?sig=sig12",
        });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(getByTestId("vault-name-row-11")).toBeTruthy());

    // Pull photo on demand
    fireEvent.press(getByTestId("vault-name-row-11"));
    const pulledImg = await waitFor(() => getByTestId("vault-pulled-image"));
    expect(pulledImg.props.cachePolicy).toBe("none");
    expect(pulledImg.props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/11/file/?sig=sig11`,
      headers: {
        "X-Vault-Token": GRANT,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });

    // Close viewer -> clears memory image cache immediately
    fireEvent.press(getByTestId("vault-viewer-close"));
    expect(queryByTestId("vault-pulled-viewer")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();

    // Pull video on demand
    fireEvent.press(getByTestId("vault-name-row-12"));
    await waitFor(() => expect(getByTestId("vault-pulled-video")).toBeTruthy());
  });

  it("intercepts 403 locked responses and clears memory immediately", async () => {
    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/names/")) {
        return jsonResponse({
          count: 1,
          results: [
            {
              id: 21,
              album_id: null,
              name: "doc.jpg",
              media_type: "photo",
              size: 512,
              created_at: "2026-12-01T09:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/vault/items/21/pull/")) {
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
    await waitFor(() => expect(getByTestId("vault-name-row-21")).toBeTruthy());

    fireEvent.press(getByTestId("vault-name-row-21"));
    await waitFor(() => expect(getByTestId("vault-passphrase-input")).toBeTruthy());
    expect(queryByTestId("vault-name-list")).toBeNull();
    expect(getByTestId("vault-error-banner")).toHaveTextContent(/403/);
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });

  it("locks and clears memory on backgrounding and on grant timeout", async () => {
    jest.useFakeTimers();
    let appListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      appListener = fn;
      return { remove: jest.fn() };
    });

    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({
          token: GRANT,
          expires_at: new Date(Date.now() + 5_000).toISOString(),
          unlocked: true,
        });
      }
      if (url.includes("/api/vault/names/")) {
        return jsonResponse({ count: 0, results: [] });
      }
      if (url.endsWith("/api/vault/lock/")) {
        return new Response(null, { status: 204 });
      }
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
    await waitFor(() => expect(getByTestId("vault-name-list")).toBeTruthy());

    // Backgrounding immediately locks and calls /api/vault/lock/ on port 8001.
    await act(async () => {
      appListener?.("background");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(queryByTestId("vault-name-list")).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
    expect(door.calls.some((c) => c.url === `${DOOR_ORIGIN}/api/vault/lock/` && c.token === GRANT)).toBe(true);

    // Unlock again and verify auto-lock timer fires after TTL.
    fireEvent.changeText(getByTestId("vault-passphrase-input"), "passphrase-123");
    await act(async () => {
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("vault-name-list")).toBeTruthy());

    act(() => {
      jest.advanceTimersByTime(180_000);
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(getByTestId("vault-notice-banner")).toBeTruthy();
  });

  it("supports album/trash scope, media-type filters, list/cards mode, and header 8001 browser shortcut (1A)", async () => {
    const browserSpy = jest
      .spyOn(WebBrowser, "openBrowserAsync")
      .mockResolvedValue({ type: WebBrowser.WebBrowserResultType.CANCEL });
    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/albums/?")) {
        return jsonResponse({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 5, title: "Trips", item_count: 1, created_at: "2026-12-01T00:00:00Z" }],
        });
      }
      if (url.includes("/api/vault/names/")) {
        if (url.includes("album_id=5")) {
          return jsonResponse({
            count: 1,
            results: [
              { id: 31, album_id: 5, name: "trip_pic.jpg", media_type: "photo", size: 1000, created_at: "2026-12-01T09:00:00Z" },
            ],
          });
        }
        return jsonResponse({
          count: 2,
          results: [
            { id: 1, album_id: null, name: "a.jpg", media_type: "photo", size: 1024, created_at: "2026-12-01T09:00:00Z" },
            { id: 2, album_id: null, name: "b.mp4", media_type: "video", size: 2048, created_at: "2026-12-01T10:00:00Z" },
          ],
        });
      }
      if (url.includes("/api/vault/items/?trashed=true")) {
        return jsonResponse({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 99,
              album_id: null,
              name: "old_trash.jpg",
              media_type: "photo",
              size: 500,
              created_at: "2026-12-01T08:00:00Z",
              trashed_at: "2026-12-02T08:00:00Z",
              has_thumb: false,
              thumb_url: null,
              file_url: "/api/vault/items/99/file/?sig=t99",
            },
          ],
        });
      }
      if (url.includes("/api/vault/items/?page_size=200")) {
        return jsonResponse({
          count: 2,
          next: null,
          previous: null,
          results: [
            {
              id: 1,
              album_id: null,
              name: "a.jpg",
              media_type: "photo",
              size: 1024,
              created_at: "2026-12-01T09:00:00Z",
              trashed_at: null,
              has_thumb: true,
              thumb_url: "/api/vault/items/1/thumb/?sig=th1",
              file_url: "/api/vault/items/1/file/?sig=f1",
            },
            {
              id: 2,
              album_id: null,
              name: "b.mp4",
              media_type: "video",
              size: 2048,
              created_at: "2026-12-01T10:00:00Z",
              trashed_at: null,
              has_thumb: false,
              thumb_url: null,
              file_url: "/api/vault/items/2/file/?sig=f2",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );

    fireEvent.changeText(await waitFor(() => getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(getByTestId("vault-name-row-1")).toBeTruthy());

    // Media filter: Videos only
    fireEvent.press(getByTestId("vault-filter-video"));
    expect(queryByTestId("vault-name-row-1")).toBeNull();
    expect(getByTestId("vault-name-row-2")).toBeTruthy();

    fireEvent.press(getByTestId("vault-filter-all"));
    expect(getByTestId("vault-name-row-1")).toBeTruthy();

    // Switch to Cards mode -> loads :8001 thumbnails with cachePolicy="none" and X-Vault-Token
    fireEvent.press(getByTestId("vault-mode-cards"));
    const thumb = await waitFor(() => getByTestId("vault-card-thumb-1"));
    expect(thumb.props.cachePolicy).toBe("none");
    expect(thumb.props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/1/thumb/?sig=th1`,
      headers: {
        "X-Vault-Token": GRANT,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });

    // Switch back to List mode and select album
    fireEvent.press(getByTestId("vault-mode-list"));
    await waitFor(() => expect(getByTestId("vault-scope-album-5")).toBeTruthy());
    fireEvent.press(getByTestId("vault-scope-album-5"));
    await waitFor(() => expect(getByTestId("vault-name-row-31")).toBeTruthy());

    // Switch to Trash scope
    fireEvent.press(getByTestId("vault-scope-trash"));
    await waitFor(() => expect(getByTestId("vault-name-row-99")).toBeTruthy());

    // Header 8001 browser shortcut
    fireEvent.press(getByTestId("vault-open-browser-header"));
    expect(browserSpy).toHaveBeenCalledWith(`${DOOR_ORIGIN}/`);
  });

  it("reuses in-memory session across page unmount/remount and keeps session on transient error (1B)", async () => {
    let failNames = false;
    const main = makeClient(MAIN_ORIGIN, async ({ token }) =>
      jsonResponse({
        has_passphrase: true,
        unlocked: token === GRANT,
        expires_at: token === GRANT ? "2099-01-01T00:00:00Z" : null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/names/")) {
        if (failNames) return jsonResponse({ detail: "temporary error" }, 500);
        return jsonResponse({
          count: 1,
          results: [{ id: 1, album_id: null, name: "kept.jpg", media_type: "photo", size: 100, created_at: "2026-12-01T09:00:00Z" }],
        });
      }
      if (url.includes("/api/vault/albums/")) {
        return jsonResponse({ count: 0, next: null, previous: null, results: [] });
      }
      return new Response(null, { status: 204 });
    });

    const first = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );
    fireEvent.changeText(await waitFor(() => first.getByTestId("vault-passphrase-input")), "passphrase-123");
    fireEvent.press(first.getByTestId("vault-unlock-submit"));
    await waitFor(() => expect(first.getByTestId("vault-name-row-1")).toBeTruthy());

    // Unmount (e.g. user navigates to another tab) -> must NOT lockVault
    first.unmount();
    expect(door.calls.some((c) => c.url.endsWith("/api/vault/lock/"))).toBe(false);

    // Remount -> reuses session token immediately without passphrase prompt
    failNames = true;
    const second = renderWithProviders(
      <VaultScreen mainClient={main.client} privateClient={door.client} getServerUrl={() => MAIN_ORIGIN} />,
      main.client
    );
    await waitFor(() => expect(second.getByTestId("vault-name-list")).toBeTruthy());
    expect(second.queryByTestId("vault-passphrase-input")).toBeNull();

    // Transient 500 error keeps session alive and shows retry button
    await waitFor(() => expect(second.getByTestId("vault-retry-load")).toBeTruthy());
    failNames = false;
    fireEvent.press(second.getByTestId("vault-retry-load"));
    await waitFor(() => expect(second.getByTestId("vault-name-row-1")).toBeTruthy());
  });

  it("relaxes foreground timeout during video playback via keep-alive and ignores transient inactive state (1C)", async () => {
    jest.useFakeTimers();
    let appListener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      appListener = fn;
      return { remove: jest.fn() };
    });

    const main = makeClient(MAIN_ORIGIN, async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const door = makeClient(DOOR_ORIGIN, async ({ url }) => {
      if (url.endsWith("/api/vault/unlock/")) {
        return jsonResponse({ token: GRANT, expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/api/vault/names/")) {
        return jsonResponse({
          count: 1,
          results: [{ id: 12, album_id: null, name: "movie.mp4", media_type: "video", size: 4096, created_at: "2026-12-01T10:00:00Z" }],
        });
      }
      if (url.endsWith("/api/vault/items/12/pull/")) {
        return jsonResponse({
          id: 12,
          album_id: null,
          name: "movie.mp4",
          media_type: "video",
          size: 4096,
          created_at: "2026-12-01T10:00:00Z",
          trashed_at: null,
          has_library_photo: false,
          has_thumb: false,
          thumb_url: null,
          file_url: "/api/vault/items/12/file/?sig=sig12",
        });
      }
      if (url.endsWith("/api/vault/thumbs/status/")) {
        return jsonResponse({ pending: 0 });
      }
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
    await waitFor(() => expect(getByTestId("vault-name-row-12")).toBeTruthy());

    await act(async () => {
      fireEvent.press(getByTestId("vault-name-row-12"));
      await Promise.resolve();
    });
    await waitFor(() => expect(getByTestId("vault-pulled-video")).toBeTruthy());

    // Transient "inactive" (e.g. fullscreen transition or system sheet) must NOT kick out playback.
    await act(async () => {
      appListener?.("inactive");
      await Promise.resolve();
    });
    expect(getByTestId("vault-pulled-video")).toBeTruthy();

    // Advance 4 minutes (> 3-minute default TTL): keep-alive fires and video stays open!
    await act(async () => {
      jest.advanceTimersByTime(240_000);
      await Promise.resolve();
    });
    expect(getByTestId("vault-pulled-video")).toBeTruthy();
    expect(door.calls.some((c) => c.url === `${DOOR_ORIGIN}/api/vault/thumbs/status/` && c.token === GRANT)).toBe(true);

    // Real backgrounding still locks immediately and clears memory cache.
    await act(async () => {
      appListener?.("background");
      await Promise.resolve();
    });
    expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
  });
});
