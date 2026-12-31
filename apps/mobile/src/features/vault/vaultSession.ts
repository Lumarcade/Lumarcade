export type VaultSessionSnapshot = {
  token: string;
  doorOrigin: string;
  expiresAtMs: number;
  lastActivityAtMs: number;
};

let session: VaultSessionSnapshot | null = null;
let cachedDoorOrigin: string | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeVaultSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hasActiveVaultSession(expectedDoorOrigin?: string | null): boolean {
  return getVaultSession(expectedDoorOrigin) !== null;
}

export function getVaultSession(expectedDoorOrigin?: string | null): VaultSessionSnapshot | null {
  if (!session) return null;
  if (Date.now() >= session.expiresAtMs) {
    session = null;
    notify();
    return null;
  }
  if (expectedDoorOrigin && session.doorOrigin !== expectedDoorOrigin) {
    session = null;
    notify();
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
  notify();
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

export function clearVaultSession(): void {
  if (session === null) return;
  session = null;
  notify();
}

export function getCachedDoorOrigin(): string | null {
  return cachedDoorOrigin;
}

export function setCachedDoorOrigin(origin: string | null): void {
  cachedDoorOrigin = origin;
}
