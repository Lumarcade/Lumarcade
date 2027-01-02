import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { Image } from "expo-image";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  endpoints,
  type ApiClient,
  type VaultStatus,
} from "@librephotos/api-client";
import {
  createMediaSourceConfig,
  type MediaSourceContextValue,
} from "@/features/mediaSource/MediaSourceContext";
import {
  privateDoorHostLabel,
  privateDoorOrigin,
  privateDoorUrl,
  VAULT_GRANT_TTL_MS,
  VAULT_KEEPALIVE_INTERVAL_MS,
  VAULT_PLAYBACK_IDLE_TIMEOUT_MS,
} from "@/features/vault/privateDoor";
import {
  clearVaultSession,
  consumeVaultSessionForLock,
  getVaultSession,
  isPrivacyShieldMounted,
  setVaultSession,
  subscribeVaultSession,
  touchVaultSession,
  type VaultSessionClearReason,
} from "@/features/vault/vaultSession";

export type UnlockMethod = "passphrase" | "gesture";
export type LockReason = VaultSessionClearReason;

export type UseVaultSessionControllerOptions = {
  mainClient: ApiClient;
  privateClient: ApiClient;
  getServerUrl: () => string;
  isPlaybackActive: boolean;
  onResetUiRef: { current: () => void };
};

export function mapVaultError(error: unknown, t: (key: string) => string): string {
  if (error instanceof ApiError) {
    if (error.serverCode === "private_door_lan_only") return t("vault.errorLanOnly");
    if (error.serverCode === "vault_locked_out" || error.status === 429) return t("vault.errorLockedOut");
    if (error.serverCode === "vault_gesture_wrong") return t("vault.errorWrongGesture");
    if (error.serverCode === "vault_gesture_disabled") return t("vault.errorGestureDisabled");
    if (error.serverCode === "vault_passphrase_wrong") return t("vault.errorWrongPassphrase");
    if (error.serverCode === "vault_locked" || error.status === 403) return t("vault.errorLocked403");
  }
  return t("vault.errorConnection");
}

export function parseExpiryMs(expiresAt: string | null | undefined): number {
  const maxExpiry = Date.now() + VAULT_GRANT_TTL_MS;
  if (!expiresAt) return maxExpiry;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed) || parsed <= Date.now()) return maxExpiry;
  return Math.min(parsed, maxExpiry);
}

export type VaultSessionController = {
  serverUrl: string;
  doorOrigin: string | null;
  hostLabel: string | null;
  mediaSource: MediaSourceContextValue;
  status: VaultStatus | null;
  statusLoading: boolean;
  grant: string | null;
  grantRef: { current: string | null };
  mountedRef: { current: boolean };
  unlockMode: UnlockMethod;
  setUnlockMode: (mode: UnlockMethod) => void;
  passphrase: string;
  setPassphrase: (value: string) => void;
  unlocking: boolean;
  errorMessage: string | null;
  setErrorMessage: (message: string | null) => void;
  canRetryLoad: boolean;
  setCanRetryLoad: (value: boolean) => void;
  noticeMessage: string | null;
  setNoticeMessage: (message: string | null) => void;
  clearMemoryImageCache: () => void;
  renewSessionWindow: (ttlMs: number) => void;
  lockSession: (reason: LockReason) => void;
  handleApiError: (error: unknown, opts?: { allowRetry?: boolean }) => void;
  loadStatus: () => Promise<void>;
  handlePassphraseSubmit: () => void;
  handleGestureComplete: (pattern: number[]) => void;
  openInBrowser: () => void;
};

/**
 * Manages the ephemeral in-memory vault session on port 8001:
 * unlock (passphrase/gesture), single ref-based auto-lock timer (no scroll re-renders),
 * 90s foreground keep-alive during playback, AppState background lock fallback,
 * and atomic memory/cache wipe on lock.
 */
export function useVaultSessionController({
  mainClient,
  privateClient,
  getServerUrl,
  isPlaybackActive,
  onResetUiRef,
}: UseVaultSessionControllerOptions): VaultSessionController {
  const { t } = useTranslation();
  const serverUrl = getServerUrl();
  const doorOrigin = privateDoorOrigin(serverUrl);
  const hostLabel = privateDoorHostLabel(serverUrl);

  const initialSession = useMemo(() => getVaultSession(doorOrigin), [doorOrigin]);

  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [grant, setGrant] = useState<string | null>(() => initialSession?.token ?? null);
  const [unlockMode, setUnlockMode] = useState<UnlockMethod>("passphrase");
  const [passphrase, setPassphrase] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canRetryLoad, setCanRetryLoad] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const grantRef = useRef<string | null>(initialSession?.token ?? null);
  const expiresAtMsRef = useRef<number | null>(initialSession?.expiresAtMs ?? null);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduledFireAtRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const lockSessionRef = useRef<(reason: LockReason) => void>(() => undefined);

  const mediaSource = useMemo(
    () => createMediaSourceConfig({ mode: "vault", serverUrl, vaultGrant: grant }),
    [serverUrl, grant]
  );

  const clearMemoryImageCache = useCallback(() => {
    void Image.clearMemoryCache?.().catch(() => undefined);
  }, []);

  const clearExpiryTimer = useCallback(() => {
    if (expiryTimerRef.current !== null) {
      clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    scheduledFireAtRef.current = null;
  }, []);

  const scheduleExpiryCheck = useCallback(() => {
    clearExpiryTimer();
    const targetMs = expiresAtMsRef.current;
    if (!grantRef.current || targetMs === null) return;
    const now = Date.now();
    const remaining = targetMs - now;
    if (remaining <= 0) {
      lockSessionRef.current("timeout");
      return;
    }
    scheduledFireAtRef.current = targetMs;
    expiryTimerRef.current = setTimeout(() => {
      expiryTimerRef.current = null;
      scheduledFireAtRef.current = null;
      const latestTarget = expiresAtMsRef.current;
      if (!grantRef.current || latestTarget === null) return;
      if (Date.now() >= latestTarget) {
        lockSessionRef.current("timeout");
        return;
      }
      scheduleExpiryCheck();
    }, remaining);
  }, [clearExpiryTimer]);

  const renewSessionWindow = useCallback(
    (ttlMs: number) => {
      const updated = touchVaultSession(ttlMs);
      const nextExpiry = updated ? updated.expiresAtMs : Date.now() + ttlMs;
      expiresAtMsRef.current = nextExpiry;
      // Only arm/reschedule if no timer is scheduled or the deadline shortened
      // (e.g. closing viewer back to idle TTL). Extending forward on scroll does
      // zero React state updates and zero timer rebuilds.
      if (
        grantRef.current &&
        (scheduledFireAtRef.current === null || nextExpiry < scheduledFireAtRef.current)
      ) {
        scheduleExpiryCheck();
      }
    },
    [scheduleExpiryCheck]
  );

  const resetUnlockedUi = useCallback(
    (reason: LockReason) => {
      expiresAtMsRef.current = null;
      clearExpiryTimer();
      onResetUiRef.current();

      if (!mountedRef.current) return;

      setGrant(null);
      setPassphrase("");
      setCanRetryLoad(false);

      if (reason === "timeout" || reason === "expired") {
        setNoticeMessage(t("vault.lockedByTimeout"));
      } else if (reason === "background") {
        setNoticeMessage(t("vault.lockedByBackground"));
      } else if (reason === "expired_403") {
        setErrorMessage(t("vault.lockedByServer403"));
      }
    },
    [clearExpiryTimer, onResetUiRef, t]
  );

  const lockSession = useCallback(
    (reason: LockReason) => {
      const prevGrant = grantRef.current;
      grantRef.current = null;
      const consumed = consumeVaultSessionForLock(reason);
      resetUnlockedUi(reason);
      clearMemoryImageCache();

      const tokenToLock = consumed?.token ?? prevGrant;
      if (tokenToLock) {
        void endpoints.lockVault(privateClient, tokenToLock).catch(() => undefined);
      }
    },
    [clearMemoryImageCache, privateClient, resetUnlockedUi]
  );
  lockSessionRef.current = lockSession;

  const handleApiError = useCallback(
    (error: unknown, { allowRetry = false }: { allowRetry?: boolean } = {}) => {
      if (error instanceof ApiError && error.status === 403) {
        if (error.serverCode === "private_door_lan_only") {
          setCanRetryLoad(allowRetry);
          setErrorMessage(mapVaultError(error, t));
          return;
        }
        if (error.serverCode === "vault_bad_signature") {
          setCanRetryLoad(allowRetry);
          setErrorMessage(t("vault.viewerError"));
          return;
        }
        lockSession("expired_403");
        return;
      }
      setCanRetryLoad(allowRetry);
      setErrorMessage(mapVaultError(error, t));
    },
    [lockSession, t]
  );

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    const cached = getVaultSession(privateDoorOrigin(getServerUrl()));
    try {
      const next = await endpoints.fetchVaultStatus(mainClient, cached?.token);
      if (!mountedRef.current) return;
      setStatus(next);
      if (!next.gesture_enabled) {
        setUnlockMode("passphrase");
      } else if (next.default_unlock_method === "gesture") {
        setUnlockMode("gesture");
      }
      if (cached && !next.unlocked) {
        clearVaultSession("expired");
        grantRef.current = null;
        expiresAtMsRef.current = null;
        clearExpiryTimer();
        setGrant(null);
        setNoticeMessage(t("vault.lockedByTimeout"));
      }
    } catch {
      if (!mountedRef.current) return;
      setStatus(null);
    } finally {
      if (mountedRef.current) setStatusLoading(false);
    }
  }, [clearExpiryTimer, getServerUrl, mainClient, t]);

  useEffect(() => {
    mountedRef.current = true;
    void loadStatus();
    return () => {
      mountedRef.current = false;
      clearExpiryTimer();
      clearMemoryImageCache();
    };
  }, [clearExpiryTimer, clearMemoryImageCache, loadStatus]);

  useEffect(() => {
    return subscribeVaultSession((event) => {
      if (event.type === "clear" && grantRef.current !== null) {
        grantRef.current = null;
        resetUnlockedUi(event.reason);
      }
    });
  }, [resetUnlockedUi]);

  useEffect(() => {
    if (isPrivacyShieldMounted()) return;
    const sub = AppState.addEventListener("change", (nextState) => {
      if (isPrivacyShieldMounted()) return;
      if (nextState === "background") {
        lockSession("background");
      }
    });
    return () => sub.remove();
  }, [lockSession]);

  useEffect(() => {
    if (!grant) {
      clearExpiryTimer();
      return;
    }
    scheduleExpiryCheck();
    return clearExpiryTimer;
  }, [clearExpiryTimer, grant, scheduleExpiryCheck]);

  // Foreground keep-alive while viewing/streaming or in private reels so playback is not kicked.
  useEffect(() => {
    if (!grant || !isPlaybackActive) return;
    renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);

    const timer = setInterval(() => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return;
      void endpoints
        .fetchVaultThumbStatus(privateClient, activeGrant)
        .then(() => {
          if (!mountedRef.current || grantRef.current !== activeGrant) return;
          renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || grantRef.current !== activeGrant) return;
          if (error instanceof ApiError && error.status === 403 && error.serverCode !== "private_door_lan_only") {
            lockSession("expired_403");
          }
        });
    }, VAULT_KEEPALIVE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [grant, isPlaybackActive, lockSession, privateClient, renewSessionWindow]);

  const performUnlock = useCallback(
    async (credentials: { passphrase?: string; gesture?: number[] }) => {
      setErrorMessage(null);
      setCanRetryLoad(false);
      setNoticeMessage(null);
      setUnlocking(true);
      try {
        const res = await endpoints.unlockVault(privateClient, credentials);
        if (!mountedRef.current) return;
        const expiryMs = parseExpiryMs(res.expires_at);
        const origin = privateDoorOrigin(getServerUrl()) ?? "";
        grantRef.current = res.token;
        expiresAtMsRef.current = expiryMs;
        setVaultSession({ token: res.token, doorOrigin: origin, expiresAtMs: expiryMs });
        setPassphrase("");
        setGrant(res.token);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setErrorMessage(mapVaultError(error, t));
      } finally {
        if (mountedRef.current) setUnlocking(false);
      }
    },
    [getServerUrl, privateClient, t]
  );

  const handlePassphraseSubmit = useCallback(() => {
    if (!passphrase || unlocking) return;
    void performUnlock({ passphrase });
  }, [passphrase, performUnlock, unlocking]);

  const handleGestureComplete = useCallback(
    (pattern: number[]) => {
      if (unlocking) return;
      void performUnlock({ gesture: pattern });
    },
    [performUnlock, unlocking]
  );

  const openInBrowser = useCallback(() => {
    const url = privateDoorUrl(getServerUrl());
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
  }, [getServerUrl]);

  return {
    serverUrl,
    doorOrigin,
    hostLabel,
    mediaSource,
    status,
    statusLoading,
    grant,
    grantRef,
    mountedRef,
    unlockMode,
    setUnlockMode,
    passphrase,
    setPassphrase,
    unlocking,
    errorMessage,
    setErrorMessage,
    canRetryLoad,
    setCanRetryLoad,
    noticeMessage,
    setNoticeMessage,
    clearMemoryImageCache,
    renewSessionWindow,
    lockSession,
    handleApiError,
    loadStatus,
    handlePassphraseSubmit,
    handleGestureComplete,
    openInBrowser,
  };
}
