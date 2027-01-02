import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import { clearVaultSession, getVaultSession, setVaultSession } from "./vaultSession";
import { VaultPrivacyShield } from "./VaultPrivacyShield";
import { VaultScreen } from "./VaultScreen";
import { jsonResponse, makeMockClient, renderWithProviders } from "@/test/test-utils";

describe("VaultPrivacyShield", () => {
  let listener: ((state: AppStateStatus) => void) | undefined;
  let addSpy: jest.SpyInstance;

  beforeEach(() => {
    clearVaultSession();
    globalThis.__mockPathname = "/(tabs)/photos";
    jest.clearAllMocks();
    listener = undefined;
    addSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
      listener = fn;
      return { remove: jest.fn() };
    });
  });

  afterEach(() => {
    addSpy.mockRestore();
    clearVaultSession();
    globalThis.__mockPathname = "/";
  });

  it("stays hidden when not on vault route and no active vault session exists", () => {
    const { queryByTestId } = render(<VaultPrivacyShield />);
    act(() => {
      listener?.("inactive");
      listener?.("background");
    });
    expect(queryByTestId("vault-privacy-shield")).toBeNull();
  });

  it("covers both inactive and background immediately when a vault session is active and locks on background", async () => {
    const calls: string[] = [];
    const privateClient = makeMockClient(async (url) => {
      calls.push(url);
      return jsonResponse({ ok: true });
    });

    const { queryByTestId, getByTestId } = render(<VaultPrivacyShield privateClient={privateClient} />);
    act(() => {
      setVaultSession({
        token: "secret-grant",
        doorOrigin: "http://192.168.1.10:8001",
        expiresAtMs: Date.now() + 60_000,
      });
    });

    act(() => {
      listener?.("inactive");
    });
    expect(getByTestId("vault-privacy-shield")).toBeTruthy();
    expect(getVaultSession()).not.toBeNull();

    act(() => {
      listener?.("background");
    });
    expect(getByTestId("vault-privacy-shield")).toBeTruthy();
    expect(getVaultSession()).toBeNull();
    expect(Image.clearMemoryCache).toHaveBeenCalled();
    await waitFor(() => expect(calls.some((u) => u.includes("/vault/lock/"))).toBe(true));

    act(() => {
      listener?.("active");
    });
    expect(queryByTestId("vault-privacy-shield")).toBeNull();
  });

  it("covers inactive and background on /vault route even before unlocking", () => {
    globalThis.__mockPathname = "/vault";
    const { queryByTestId, getByTestId } = render(<VaultPrivacyShield />);

    act(() => {
      listener?.("inactive");
    });
    expect(getByTestId("vault-privacy-shield")).toBeTruthy();

    act(() => {
      listener?.("active");
    });
    expect(queryByTestId("vault-privacy-shield")).toBeNull();
  });

  it("locks and clears memory cache exactly once when VaultPrivacyShield and VaultScreen are mounted together", async () => {
    const prevCurrentState = AppState.currentState;
    Object.defineProperty(AppState, "currentState", {
      configurable: true,
      value: "active",
    });

    const listeners: ((state: AppStateStatus) => void)[] = [];
    addSpy.mockImplementation((_type: string, fn: (state: AppStateStatus) => void) => {
      listeners.push(fn);
      return { remove: jest.fn() };
    });

    const mainClient = makeMockClient(async () =>
      jsonResponse({
        has_passphrase: true,
        unlocked: false,
        expires_at: null,
        has_gesture: false,
        gesture_enabled: false,
        default_unlock_method: "passphrase",
      })
    );
    const doorCalls: string[] = [];
    const doorClient = makeMockClient(async (url) => {
      doorCalls.push(url);
      if (url.includes("/vault/unlock/")) {
        return jsonResponse({ token: "shared-grant", expires_at: "2099-01-01T00:00:00Z", unlocked: true });
      }
      if (url.includes("/vault/albums/")) {
        return jsonResponse({ count: 0, next: null, previous: null, results: [] });
      }
      if (url.includes("/vault/items/")) {
        return jsonResponse({ count: 0, next: null, previous: null, results: [] });
      }
      if (url.includes("/vault/lock/")) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    });

    try {
      globalThis.__mockPathname = "/vault";
      const { getByTestId, queryByTestId } = renderWithProviders(
        <>
          <VaultScreen
            mainClient={mainClient}
            privateClient={doorClient}
            getServerUrl={() => "http://192.168.1.50:8000"}
          />
          <VaultPrivacyShield privateClient={doorClient} />
        </>,
        mainClient
      );

      const input = await waitFor(() => getByTestId("vault-passphrase-input"));
      fireEvent.changeText(input, "secret-123");
      fireEvent.press(getByTestId("vault-unlock-submit"));
      await waitFor(() => expect(getByTestId("vault-timeline-list")).toBeTruthy());

      jest.mocked(Image.clearMemoryCache).mockClear();
      const lockCallsBefore = doorCalls.filter((u) => u.includes("/vault/lock/")).length;

      act(() => {
        for (const fn of listeners) fn("background");
      });

      await waitFor(() => expect(getByTestId("vault-privacy-shield")).toBeTruthy());
      expect(getVaultSession()).toBeNull();
      expect(doorCalls.filter((u) => u.includes("/vault/lock/")).length - lockCallsBefore).toBe(1);
      expect(Image.clearMemoryCache).toHaveBeenCalledTimes(1);

      act(() => {
        for (const fn of listeners) fn("active");
      });
      await waitFor(() => expect(queryByTestId("vault-privacy-shield")).toBeNull());
      expect(queryByTestId("vault-timeline-list")).toBeNull();
      expect(getByTestId("vault-passphrase-input")).toBeTruthy();
    } finally {
      Object.defineProperty(AppState, "currentState", {
        configurable: true,
        value: prevCurrentState,
      });
    }
  });
});
