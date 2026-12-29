import {
  privateDoorOrigin,
  privateDoorUrl,
  vaultMediaHeaders,
  vaultMediaUrl,
} from "@/features/vault/privateDoor";

describe("privateDoor helpers", () => {
  it("rewrites main server URLs to isolated port 8001", () => {
    expect(privateDoorOrigin("http://192.168.1.20:8000")).toBe("http://192.168.1.20:8001");
    expect(privateDoorOrigin("https://home.local/sub/path")).toBe("https://home.local:8001");
    expect(privateDoorUrl("http://192.168.1.20:8000")).toBe("http://192.168.1.20:8001/");
    expect(privateDoorOrigin("not-a-url")).toBeNull();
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
});
