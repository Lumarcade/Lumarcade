export type QrPairingResult =
  | { ok: true; serverUrl: string }
  | { ok: false; reason: "invalid" | "privatePort" | "credentials" };

export const PRIVATE_DOOR_PORT = "8001";

/**
 * Parse a QR payload from Lumarcade's Settings -> Access card into a bare
 * main-library server origin (`http(s)://host[:port]`).
 *
 * Explicitly rejects port 8001 (Private Space), embedded credentials, and
 * non-HTTP(S) schemes.
 */
export function parsePairingQr(raw: string): QrPairingResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "invalid" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "invalid" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials" };
  }
  if (parsed.port === PRIVATE_DOOR_PORT) {
    return { ok: false, reason: "privatePort" };
  }
  if (!parsed.hostname) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, serverUrl: parsed.origin };
}
