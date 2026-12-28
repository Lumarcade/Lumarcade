import { parsePairingQr } from "./qrPairing";

describe("parsePairingQr", () => {
  it("accepts LAN HTTP main library URLs and strips paths/queries", () => {
    expect(parsePairingQr("http://192.168.1.25:8000/")).toEqual({
      ok: true,
      serverUrl: "http://192.168.1.25:8000",
    });
    expect(parsePairingQr("http://192.168.1.25:8000/upload/backup?foo=1")).toEqual({
      ok: true,
      serverUrl: "http://192.168.1.25:8000",
    });
  });

  it("accepts HTTPS tunnel or domain URLs", () => {
    expect(parsePairingQr("https://photos.example.com/login")).toEqual({
      ok: true,
      serverUrl: "https://photos.example.com",
    });
  });

  it("rejects port 8001 private space URLs", () => {
    expect(parsePairingQr("http://192.168.1.25:8001/")).toEqual({
      ok: false,
      reason: "privatePort",
    });
  });

  it("rejects URLs containing embedded username or password", () => {
    expect(parsePairingQr("http://user:pass@192.168.1.25:8000/")).toEqual({
      ok: false,
      reason: "credentials",
    });
  });

  it("rejects non-HTTP schemes and malformed strings", () => {
    expect(parsePairingQr("ftp://192.168.1.25:8000")).toEqual({ ok: false, reason: "invalid" });
    expect(parsePairingQr("not a url")).toEqual({ ok: false, reason: "invalid" });
    expect(parsePairingQr("")).toEqual({ ok: false, reason: "invalid" });
  });
});
