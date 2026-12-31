import { act, render, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import { clearVaultSession, getVaultSession, setVaultSession } from "./vaultSession";
import { VaultPrivacyShield } from "./VaultPrivacyShield";
import { jsonResponse, makeMockClient } from "@/test/test-utils";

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
});
