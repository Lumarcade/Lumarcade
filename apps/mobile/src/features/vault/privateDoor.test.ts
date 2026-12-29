import {
  privateDoorHostLabel,
  privateDoorOrigin,
  privateDoorUrl,
  vaultMediaHeaders,
  vaultMediaUrl,
} from "@/features/vault/privateDoor";
import {
  clearVaultSession,
  getCachedDoorOrigin,
  getVaultSession,
  setCachedDoorOrigin,
  setVaultSession,
  touchVaultSession,
} from "@/features/vault/vaultSession";

describe("privateDoor helpers", () => {
  beforeEach(() => {
    clearVaultSession();
    setCachedDoorOrigin(null);
  });

  it("rewrites main server URLs to isolated port 8001", () => {
    expect(privateDoorOrigin("http://192.168.1.20:8000")).toBe("http://192.168.1.20:8001");
    expect(privateDoorOrigin("  http://192.168.1.20:8000  ")).toBe("http://192.168.1.20:8001");
    expect(privateDoorOrigin("https://home.local/sub/path")).toBe("https://home.local:8001");
    expect(privateDoorHostLabel("http://192.168.1.20:8000")).toBe("192.168.1.20:8001");
    expect(privateDoorUrl("http://192.168.1.20:8000")).toBe("http://192.168.1.20:8001/");
    expect(privateDoorOrigin("not-a-url")).toBeNull();
    expect(privateDoorHostLabel("not-a-url")).toBeNull();
    expect(privateDoorUrl("")).toBeNull();
  });

  it("builds port 8001 media URLs from relative paths and rejects foreign hosts", () => {
    expect(vaultMediaUrl("http://192.168.1.20:8000", "/api/vault/items/7/file/?sig=abc")).toBe(
      "http://192.168.1.20:8001/api/vault/items/7/file/?sig=abc"
    );
    expect(vaultMediaUrl("http://192.168.1.20:8000", "http://192.168.1.20:8000/api/vault/items/7/file/?sig=abc")).toBe(
      "http://192.168.1.20:8001/api/vault/items/7/file/?sig=abc"
    );
    expect(vaultMediaUrl("http://192.168.1.20:8000", "https://evil.example/api/vault/items/7/file/?sig=abc")).toBeNull();
    expect(vaultMediaUrl("http://192.168.1.20:8000", "")).toBeNull();
  });

  it("attaches X-Vault-Token and no-store headers", () => {
    expect(vaultMediaHeaders("grant-xyz")).toEqual({
      "X-Vault-Token": "grant-xyz",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    });
  });

  it("manages ephemeral in-memory vault session by door origin and expiry", () => {
    const origin = "http://192.168.1.20:8001";
    const snap = setVaultSession({
      token: "grant-1",
      doorOrigin: origin,
      expiresAtMs: Date.now() + 60_000,
    });
    expect(snap.token).toBe("grant-1");
    expect(getCachedDoorOrigin()).toBe(origin);
    expect(getVaultSession(origin)?.token).toBe("grant-1");

    const touched = touchVaultSession(120_000);
    expect(touched?.expiresAtMs).toBeGreaterThan(Date.now() + 60_000);

    // Mismatched origin invalidates session.
    expect(getVaultSession("http://192.168.1.99:8001")).toBeNull();
    expect(getVaultSession(origin)).toBeNull();

    // Expired session returns null.
    setVaultSession({
      token: "grant-2",
      doorOrigin: origin,
      expiresAtMs: Date.now() - 10,
    });
    expect(getVaultSession(origin)).toBeNull();
  });
});
