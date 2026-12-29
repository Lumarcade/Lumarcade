export const PRIVATE_DOOR_PORT = "8001";
export const VAULT_GRANT_TTL_MS = 3 * 60 * 1000;
export const VAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
export const VAULT_PLAYBACK_IDLE_TIMEOUT_MS = 20 * 60 * 1000;
export const VAULT_KEEPALIVE_INTERVAL_MS = 90 * 1000;

export function privateDoorOrigin(serverUrl: string): string | null {
  try {
    const trimmed = serverUrl.trim();
    if (!trimmed) return null;
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.port = PRIVATE_DOOR_PORT;
    parsed.pathname = "/";
    parsed.search = "";
    parsed.hash = "";
    return parsed.origin;
  } catch {
    return null;
  }
}

export function privateDoorHostLabel(serverUrl: string): string | null {
  const origin = privateDoorOrigin(serverUrl);
  if (!origin) return null;
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

export function privateDoorUrl(serverUrl: string): string | null {
  const origin = privateDoorOrigin(serverUrl);
  return origin ? `${origin}/` : null;
}

export function vaultMediaUrl(serverUrl: string, filePath: string): string | null {
  const origin = privateDoorOrigin(serverUrl);
  if (!origin) return null;
  const trimmed = filePath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) {
    return `${origin}${trimmed}`;
  }
  try {
    const base = new URL(origin);
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase() !== base.hostname.toLowerCase()) return null;
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.protocol = base.protocol;
    parsed.port = PRIVATE_DOOR_PORT;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function vaultMediaHeaders(grant: string): Record<string, string> {
  return {
    "X-Vault-Token": grant,
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  };
}
