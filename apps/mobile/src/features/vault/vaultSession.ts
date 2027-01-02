export type VaultSessionSnapshot = {
  token: string;
  doorOrigin: string;
  expiresAtMs: number;
  lastActivityAtMs: number;
};

export type VaultSessionClearReason = "manual" | "timeout" | "background" | "expired_403" | "expired";
export type VaultSessionEvent =
  | { type: "set" }
  | { type: "clear"; reason: VaultSessionClearReason };

let session: VaultSessionSnapshot | null = null;
let cachedDoorOrigin: string | null = null;
let privacyShieldCount = 0;
const listeners = new Set<(event: VaultSessionEvent) => void>();

function notify(event: VaultSessionEvent): void {
  for (const listener of listeners) {
    listener(event);
  }
}

export function subscribeVaultSession(listener: (event: VaultSessionEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerPrivacyShield(): () => void {
  privacyShieldCount += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    privacyShieldCount = Math.max(0, privacyShieldCount - 1);
  };
}

export function isPrivacyShieldMounted(): boolean {
  return privacyShieldCount > 0;
}

export function hasActiveVaultSession(expectedDoorOrigin?: string | null): boolean {
  return getVaultSession(expectedDoorOrigin) !== null;
}

export function getVaultSession(expectedDoorOrigin?: string | null): VaultSessionSnapshot | null {
  if (!session) return null;
  if (Date.now() >= session.expiresAtMs) {
    session = null;
    notify({ type: "clear", reason: "expired" });
    return null;
  }
  if (expectedDoorOrigin && session.doorOrigin !== expectedDoorOrigin) {
    session = null;
    notify({ type: "clear", reason: "expired" });
    return null;
  }
  return session;
}

export function setVaultSession(input: {
  token: string;
  doorOrigin: string;
  expiresAtMs: number;
}): VaultSessionSnapshot {
  const now = Date.now();
  session = {
    token: input.token,
    doorOrigin: input.doorOrigin,
    expiresAtMs: input.expiresAtMs,
    lastActivityAtMs: now,
  };
  cachedDoorOrigin = input.doorOrigin;
  notify({ type: "set" });
  return session;
}

export function touchVaultSession(ttlMs: number): VaultSessionSnapshot | null {
  if (!session) return null;
  const now = Date.now();
  session = {
    ...session,
    expiresAtMs: now + ttlMs,
    lastActivityAtMs: now,
  };
  return session;
}

export function consumeVaultSessionForLock(reason: VaultSessionClearReason = "manual"): VaultSessionSnapshot | null {
  if (session === null) return null;
  const active = session;
  session = null;
  notify({ type: "clear", reason });
  return active;
}

export function clearVaultSession(reason: VaultSessionClearReason = "manual"): void {
  if (session === null) return;
  session = null;
  notify({ type: "clear", reason });
}

export function getCachedDoorOrigin(): string | null {
  return cachedDoorOrigin;
}

export function setCachedDoorOrigin(origin: string | null): void {
  cachedDoorOrigin = origin;
}
