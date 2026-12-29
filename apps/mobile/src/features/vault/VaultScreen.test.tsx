import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import { createApiClient } from "@librephotos/api-client";
import { VaultScreen } from "@/features/vault/VaultScreen";
import { gestureDotCenter, hitTestGesturePad } from "@/features/vault/VaultGesturePad";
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
    expect(door.calls[1]).toEqual({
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
});
