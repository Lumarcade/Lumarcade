import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import { Image } from "expo-image";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  endpoints,
  Media,
  type ApiClient,
  type PigPhoto,
  type VaultAlbum,
  type VaultItem,
  type VaultNameEntry,
  type VaultStatus,
} from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { ScreenHeader } from "@/components/ScreenHeader";
import { SelectionActionBar, type SelectionBarAction } from "@/components/SelectionActionBar";
import { TimelineList, UNDATED_DAY, type TimelineItem } from "@/components/TimelineList";
import {
  createMediaSourceConfig,
  MediaSourceProvider,
} from "@/features/mediaSource/MediaSourceContext";
import { ReelsScreen } from "@/features/reels/ReelsScreen";
import type { ReelsBatchRequest } from "@/features/reels/useReelsQueue";
import { VaultGesturePad } from "@/features/vault/VaultGesturePad";
import { VaultMediaViewer } from "@/features/vault/VaultMediaViewer";
import { useVaultSelection } from "@/features/vault/useVaultSelection";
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
import { apiClient, privateDoorApiClient, serverAddress } from "@/lib/apiClient";
import { formatBytes, formatShortDate } from "@/lib/format";
import { useTheme } from "@/theme";

type UnlockMethod = "passphrase" | "gesture";
type LockReason = VaultSessionClearReason;
type VaultScope = "all" | "trash" | number;
type MediaFilter = "all" | "photo" | "video";
type BrowseMode = "timeline" | "names";

const VAULT_PAGE_SIZE = 200;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function mergeUniqueVaultItems(prev: VaultItem[], incoming: VaultItem[]): VaultItem[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((item) => item.id));
  const next = [...prev];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      next.push(item);
    }
  }
  return next;
}

type ViewerState = {
  items: VaultItem[];
  initialIndex: number;
};

type Props = {
  mainClient?: ApiClient;
  privateClient?: ApiClient;
  getServerUrl?: () => string;
};

function mapVaultError(error: unknown, t: (key: string) => string): string {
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

function parseExpiryMs(expiresAt: string | null | undefined): number {
  const maxExpiry = Date.now() + VAULT_GRANT_TTL_MS;
  if (!expiresAt) return maxExpiry;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed) || parsed <= Date.now()) return maxExpiry;
  return Math.min(parsed, maxExpiry);
}

function toReelsPhoto(item: VaultItem): PigPhoto {
  const id = String(item.id);
  return {
    id,
    image_hash: id,
    aspectRatio: 0.56,
    type: Media.VIDEO,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    date: item.created_at,
    location: item.name,
  };
}

/**
 * Native in-app private space (port 8001):
 * - Ephemeral in-memory unlock grant & results only (zero SQLite, zero disk cache, no prefetch).
 * - Default view reuses wave 1 `TimelineList` grouped by day (`created_at.slice(0, 10)`).
 * - Fullscreen viewer reuses `MediaPagerViewer` with `cachePolicy="none"` and `disablePrefetch={true}`.
 * - Batch multi-select reuses `SelectionActionBar` with pure in-memory selection state.
 * - Private Reels reuses `ReelsScreen` backed by `endpoints.fetchVaultRoam` (`videosOnly: true`).
 * - Optional pure-text name search mode & `:8001` web fallback remain available.
 */
export function VaultScreen({
  mainClient = apiClient,
  privateClient = privateDoorApiClient,
  getServerUrl = serverAddress,
}: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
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

  const [scope, setScope] = useState<VaultScope>("all");
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [browseMode, setBrowseMode] = useState<BrowseMode>("timeline");
  const [albums, setAlbums] = useState<VaultAlbum[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [names, setNames] = useState<VaultNameEntry[]>([]);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [viewerState, setViewerState] = useState<ViewerState | null>(null);
  const [reelsOpen, setReelsOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const {
    active: selectionActive,
    count: selectionCount,
    selectedIds,
    isSelected,
    enter: enterSelection,
    toggle: toggleSelection,
    toggleMany: toggleManySelection,
    selectAll: selectAllSelection,
    clear: clearSelection,
    prune: pruneSelection,
  } = useVaultSelection();

  const grantRef = useRef<string | null>(initialSession?.token ?? null);
  const expiresAtMsRef = useRef<number | null>(initialSession?.expiresAtMs ?? null);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduledFireAtRef = useRef<number | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const pageRef = useRef(0);
  const hasNextPageRef = useRef(false);
  const loadingPageRef = useRef(false);
  const prevScopeRef = useRef<VaultScope>(scope);
  const requestSeqRef = useRef(0);
  const pullSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const reelsItemsMapRef = useRef<Map<string, VaultItem>>(new Map());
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
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      pageRef.current = 0;
      hasNextPageRef.current = false;
      loadingPageRef.current = false;
      expiresAtMsRef.current = null;
      clearExpiryTimer();
      reelsItemsMapRef.current.clear();

      if (!mountedRef.current) return;

      clearSelection();
      setGrant(null);
      setAlbums([]);
      setNames([]);
      setItems([]);
      setTotalCount(null);
      setHasNextPage(false);
      setListLoading(false);
      setSearchInput("");
      setDebouncedQuery("");
      setViewerState(null);
      setReelsOpen(false);
      setPullingId(null);
      setActionBusy(false);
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
    [clearExpiryTimer, clearSelection, t]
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
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      listAbortRef.current?.abort();
      listAbortRef.current = null;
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

  const viewerOpen = viewerState !== null;

  // Foreground keep-alive while viewing/streaming or in private reels so playback is not kicked.
  useEffect(() => {
    if (!grant || (!viewerOpen && !reelsOpen)) return;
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
  }, [grant, lockSession, privateClient, reelsOpen, renewSessionWindow, viewerOpen]);

  // Debounce search input without scheduling redundant timers when already settled.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [debouncedQuery, searchInput]);

  // Clear selection whenever scope, browse mode, or session grant changes.
  useEffect(() => {
    clearSelection();
  }, [browseMode, clearSelection, grant, scope]);

  // Keep selection strictly scoped to live items in memory.
  useEffect(() => {
    pruneSelection(new Set(items.map((item) => item.id)));
  }, [items, pruneSelection]);

  // Load album list once unlocked (gracefully degrades on non-403 errors).
  useEffect(() => {
    if (!grant) return;
    let cancelled = false;
    void endpoints
      .fetchVaultAlbums(privateClient, grant)
      .then((list) => {
        if (!cancelled && mountedRef.current && grantRef.current === grant) {
          setAlbums(list);
        }
      })
      .catch((error: unknown) => {
        if (cancelled || !mountedRef.current || grantRef.current !== grant) return;
        if (error instanceof ApiError && error.status === 403 && error.serverCode !== "private_door_lan_only") {
          lockSession("expired_403");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [grant, lockSession, privateClient]);

  const inTrash = scope === "trash";
  const useItemSource = inTrash || browseMode === "timeline";

  // Load page 1 for grouped timeline & trash views; subsequent pages stream in via onEndReached.
  useEffect(() => {
    if (!grant || !useItemSource) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    const selectedAlbumId = typeof scope === "number" ? scope : null;
    const scopeChanged = prevScopeRef.current !== scope;
    prevScopeRef.current = scope;

    pageRef.current = 0;
    hasNextPageRef.current = false;
    loadingPageRef.current = true;
    if (scopeChanged) {
      setItems([]);
      setTotalCount(null);
    }
    setHasNextPage(false);
    setListLoading(true);
    setErrorMessage(null);
    setCanRetryLoad(false);

    const pageOpts = {
      page: 1,
      pageSize: VAULT_PAGE_SIZE,
      mediaType: mediaFilter,
      signal: controller.signal,
    };

    const request = inTrash
      ? endpoints.fetchVaultTrashedItemsPage(privateClient, grant, pageOpts)
      : selectedAlbumId !== null
        ? endpoints.fetchVaultAlbumItemsPage(privateClient, selectedAlbumId, grant, pageOpts)
        : endpoints.fetchVaultItemsPage(privateClient, grant, pageOpts);

    void request
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        setItems(res.results);
        setTotalCount(res.count);
        pageRef.current = 1;
        const more = Boolean(res.next);
        hasNextPageRef.current = more;
        setHasNextPage(more);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (requestSeqRef.current === seq) {
          loadingPageRef.current = false;
          if (mountedRef.current) {
            setListLoading(false);
          }
        }
      });

    return () => {
      controller.abort();
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
    };
  }, [grant, handleApiError, inTrash, mediaFilter, privateClient, refreshSeq, renewSessionWindow, scope, useItemSource]);

  const handleTimelineEndReached = useCallback(() => {
    const activeGrant = grantRef.current;
    if (!activeGrant || !useItemSource || loadingPageRef.current || !hasNextPageRef.current) {
      return;
    }
    const nextPage = pageRef.current + 1;
    const selectedAlbumId = typeof scope === "number" ? scope : null;
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    loadingPageRef.current = true;

    const pageOpts = {
      page: nextPage,
      pageSize: VAULT_PAGE_SIZE,
      mediaType: mediaFilter,
      signal: controller.signal,
    };

    const request = inTrash
      ? endpoints.fetchVaultTrashedItemsPage(privateClient, activeGrant, pageOpts)
      : selectedAlbumId !== null
        ? endpoints.fetchVaultAlbumItemsPage(privateClient, selectedAlbumId, activeGrant, pageOpts)
        : endpoints.fetchVaultItemsPage(privateClient, activeGrant, pageOpts);

    void request
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== activeGrant
        ) {
          return;
        }
        setItems((prev) => mergeUniqueVaultItems(prev, res.results));
        setTotalCount(res.count);
        pageRef.current = nextPage;
        const more = Boolean(res.next);
        hasNextPageRef.current = more;
        setHasNextPage(more);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== activeGrant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (requestSeqRef.current === seq) {
          loadingPageRef.current = false;
        }
        if (listAbortRef.current === controller) {
          listAbortRef.current = null;
        }
      });
  }, [handleApiError, inTrash, mediaFilter, privateClient, renewSessionWindow, scope, useItemSource]);

  // Load pure-text names for optional fast name lookup mode.
  useEffect(() => {
    if (!grant || useItemSource) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    const selectedAlbumId = typeof scope === "number" ? scope : null;

    setListLoading(true);
    setErrorMessage(null);
    setCanRetryLoad(false);

    void endpoints
      .fetchVaultNames(privateClient, grant, {
        query: debouncedQuery,
        albumId: selectedAlbumId,
        signal: controller.signal,
      })
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        setNames(res.results);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setListLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
    };
  }, [debouncedQuery, grant, handleApiError, privateClient, refreshSeq, renewSessionWindow, scope, useItemSource]);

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

  const handlePassphraseSubmit = () => {
    if (!passphrase || unlocking) return;
    void performUnlock({ passphrase });
  };

  const handleGestureComplete = useCallback(
    (pattern: number[]) => {
      if (unlocking) return;
      void performUnlock({ gesture: pattern });
    },
    [performUnlock, unlocking]
  );

  const handlePullItem = useCallback(
    (itemId: number) => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return;
      const seq = ++pullSeqRef.current;
      setPullingId(itemId);
      setErrorMessage(null);
      setCanRetryLoad(false);

      void endpoints
        .pullVaultItem(privateClient, itemId, activeGrant)
        .then((item) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          setViewerState({ items: [item], initialIndex: 0 });
          renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          handleApiError(error);
        })
        .finally(() => {
          if (mountedRef.current && pullSeqRef.current === seq) {
            setPullingId(null);
          }
        });
    },
    [handleApiError, privateClient, renewSessionWindow]
  );

  const closeViewer = useCallback(() => {
    pullSeqRef.current += 1;
    setViewerState(null);
    setPullingId(null);
    clearMemoryImageCache();
    if (grantRef.current) {
      renewSessionWindow(VAULT_GRANT_TTL_MS);
    }
  }, [clearMemoryImageCache, renewSessionWindow]);

  const removeIdsFromState = useCallback((ids: readonly number[]) => {
    const idSet = new Set(ids);
    setItems((prev) => prev.filter((item) => !idSet.has(item.id)));
    setTotalCount((prev) => (prev === null ? null : Math.max(0, prev - idSet.size)));
    setNames((prev) => prev.filter((entry) => !idSet.has(entry.id)));
    setViewerState((prev) => {
      if (!prev) return null;
      const nextItems = prev.items.filter((item) => !idSet.has(item.id));
      if (nextItems.length === 0) return null;
      return {
        items: nextItems,
        initialIndex: Math.min(prev.initialIndex, nextItems.length - 1),
      };
    });
    for (const id of ids) {
      reelsItemsMapRef.current.delete(String(id));
    }
  }, []);

  const runTrashItems = useCallback(
    async (ids: number[], trashed: boolean): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.trashVaultItems(privateClient, ids, trashed, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        clearSelection();
        setNoticeMessage(
          t(trashed ? "vault.actionDoneTrash" : "vault.actionDoneRestore", { count: ids.length })
        );
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [clearSelection, handleApiError, privateClient, removeIdsFromState, renewSessionWindow, t]
  );

  const runMoveOut = useCallback(
    async (ids: number[]): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.moveOutVaultItems(privateClient, ids, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        clearSelection();
        setNoticeMessage(t("vault.actionDoneMoveOut", { count: ids.length }));
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [clearSelection, handleApiError, privateClient, removeIdsFromState, renewSessionWindow, t]
  );

  const runPurge = useCallback(
    async (ids: number[]): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.purgeVaultItems(privateClient, ids, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        clearSelection();
        setNoticeMessage(t("vault.actionDonePurge", { count: ids.length }));
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [clearSelection, handleApiError, privateClient, removeIdsFromState, renewSessionWindow, t]
  );

  const confirmMoveOut = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      Alert.alert(
        t("vault.confirmMoveOutTitle"),
        t("vault.confirmMoveOutMessage", { count: ids.length }),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("vault.actionMoveOut"), onPress: () => void runMoveOut(ids) },
        ]
      );
    },
    [runMoveOut, t]
  );

  const confirmPurge = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      Alert.alert(
        t("vault.confirmPurgeTitle"),
        t("vault.confirmPurgeMessage", { count: ids.length }),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("vault.actionPurge"), style: "destructive", onPress: () => void runPurge(ids) },
        ]
      );
    },
    [runPurge, t]
  );

  const fetchVaultReelsBatch = useCallback(
    async (req: ReelsBatchRequest): Promise<PigPhoto[]> => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return [];
      const albumId = typeof scope === "number" ? scope : null;
      const exclude = req.exclude.map(Number).filter((n) => Number.isFinite(n));
      const drawn = await endpoints.fetchVaultRoam(privateClient, activeGrant, {
        albumId,
        count: req.count,
        videosOnly: true,
        exclude,
      });
      if (!mountedRef.current || grantRef.current !== activeGrant) return [];
      renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
      for (const v of drawn) {
        reelsItemsMapRef.current.set(String(v.id), v);
      }
      return drawn.map(toReelsPhoto);
    },
    [privateClient, renewSessionWindow, scope]
  );

  const resolveReelsVideoUri = useCallback(
    (photo: PigPhoto) => {
      const item = reelsItemsMapRef.current.get(photo.id);
      return item ? (mediaSource.resolveMediaUri(item.file_url, "video") ?? "") : "";
    },
    [mediaSource]
  );

  const resolveReelsPosterUri = useCallback(
    (photo: PigPhoto) => {
      const item = reelsItemsMapRef.current.get(photo.id);
      return item && item.has_thumb && item.thumb_url
        ? (mediaSource.resolveThumbUri(item.thumb_url) ?? "")
        : "";
    },
    [mediaSource]
  );

  const handleCloseReels = useCallback(() => {
    setReelsOpen(false);
    reelsItemsMapRef.current.clear();
    clearMemoryImageCache();
    if (grantRef.current) {
      renewSessionWindow(VAULT_GRANT_TTL_MS);
    }
  }, [clearMemoryImageCache, renewSessionWindow]);

  const openInBrowser = () => {
    const url = privateDoorUrl(getServerUrl());
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
  };

  const filteredNames = useMemo(() => {
    if (mediaFilter === "all") return names;
    return names.filter((entry) => entry.media_type === mediaFilter);
  }, [mediaFilter, names]);

  const sortedFilteredItems = useMemo(() => {
    const q = debouncedQuery.toLowerCase();
    const filtered = items.filter((item) => {
      if (mediaFilter !== "all" && item.media_type !== mediaFilter) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  }, [debouncedQuery, items, mediaFilter]);

  const timelineItems = useMemo<TimelineItem[]>(
    () =>
      sortedFilteredItems.map((item) => ({
        key: String(item.id),
        // Keep photoId non-null so PhotoTile does not draw the local-only upload badge.
        photoId: String(item.id),
        // Keep imageHash null so missing vault thumbs never fall back to port 8000 URLs.
        imageHash: null,
        type: item.media_type === "video" ? "video" : "image",
        aspectRatio: 1,
        dominantColor: null,
        thumbhash: null,
        localUri: null,
        directThumbUri:
          item.has_thumb && item.thumb_url ? mediaSource.resolveThumbUri(item.thumb_url) : null,
        day: item.created_at && item.created_at.length >= 10 ? item.created_at.slice(0, 10) : UNDATED_DAY,
      })),
    [mediaSource, sortedFilteredItems]
  );

  const selectionActions = useMemo<SelectionBarAction[]>(() => {
    if (inTrash) {
      return [
        {
          key: "restore",
          testID: "vault-action-restore",
          label: t("vault.actionRestore"),
          icon: "restore",
          disabled: actionBusy,
          onPress: () => void runTrashItems(selectedIds, false),
        },
        {
          key: "purge",
          testID: "vault-action-purge",
          label: t("vault.actionPurge"),
          icon: "deleteForever",
          destructive: true,
          disabled: actionBusy,
          onPress: () => confirmPurge(selectedIds),
        },
      ];
    }
    return [
      {
        key: "move-out",
        testID: "vault-action-move-out",
        label: t("vault.actionMoveOut"),
        icon: "leave",
        disabled: actionBusy,
        onPress: () => confirmMoveOut(selectedIds),
      },
      {
        key: "trash",
        testID: "vault-action-trash",
        label: t("vault.actionTrash"),
        icon: "trash",
        destructive: true,
        disabled: actionBusy,
        onPress: () => void runTrashItems(selectedIds, true),
      },
    ];
  }, [actionBusy, confirmMoveOut, confirmPurge, inTrash, runTrashItems, selectedIds, t]);

  const handlePressTimelineItem = useCallback(
    (gridItem: { key: string }) => {
      const id = Number(gridItem.key);
      if (selectionActive) {
        toggleSelection(id);
        return;
      }
      const index = sortedFilteredItems.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
        setViewerState({ items: sortedFilteredItems, initialIndex: index });
      }
    },
    [renewSessionWindow, selectionActive, sortedFilteredItems, toggleSelection]
  );

  const handleLongPressTimelineItem = useCallback(
    (gridItem: { key: string }) => {
      enterSelection(Number(gridItem.key));
    },
    [enterSelection]
  );

  const handleToggleTimelineDay = useCallback(
    (dayItems: { key: string }[]) => {
      toggleManySelection(dayItems.map((entry) => Number(entry.key)));
    },
    [toggleManySelection]
  );

  const handleTimelineScrollActivity = useCallback(() => {
    renewSessionWindow(VAULT_GRANT_TTL_MS);
  }, [renewSessionWindow]);

  const timelineEmptyComponent = useMemo(
    () => (
      <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
        <Text style={{ color: theme.muted, fontSize: 14 }}>
          {debouncedQuery
            ? t("vault.noMatch")
            : inTrash
              ? t("vault.emptyTrash")
              : t("vault.emptyNames")}
        </Text>
      </View>
    ),
    [debouncedQuery, inTrash, t, theme.muted]
  );

  const displayCount = useItemSource
    ? !debouncedQuery && hasNextPage && totalCount !== null
      ? totalCount
      : sortedFilteredItems.length
    : filteredNames.length;
  const isUnlocked = grant !== null;
  const showGestureOption = status === null || status.gesture_enabled;
  const hasPassphrase = status?.has_passphrase !== false;

  return (
    <SafeAreaView testID="vault-screen" style={{ flex: 1, backgroundColor: theme.background }}>
      <ScreenHeader
        testID="vault-screen-title"
        title={t("vault.title")}
        subtitle={hostLabel ? `${t("vault.portBadge")} · ${hostLabel}` : t("vault.portBadge")}
        fallback="/albums"
        closeIcon
        right={
          isUnlocked ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginRight: 4 }}>
              <Pressable
                testID="vault-lock-button"
                accessibilityRole="button"
                accessibilityLabel={t("vault.lock")}
                onPress={() => lockSession("manual")}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: theme.card,
                }}
              >
                <Icon name="lock" size={16} color={theme.text} />
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>{t("vault.lock")}</Text>
              </Pressable>
            </View>
          ) : null
        }
      />

      {!isUnlocked ? (
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          {noticeMessage ? (
            <View
              testID="vault-notice-banner"
              style={{
                padding: 12,
                borderRadius: 12,
                backgroundColor: theme.card,
                borderWidth: 1,
                borderColor: theme.border,
              }}
            >
              <Text style={{ color: theme.warning, fontSize: 13 }}>{noticeMessage}</Text>
            </View>
          ) : null}

          {errorMessage ? (
            <View
              testID="vault-error-banner"
              style={{
                padding: 12,
                borderRadius: 12,
                backgroundColor: theme.card,
                borderWidth: 1,
                borderColor: theme.danger,
              }}
            >
              <Text style={{ color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
            </View>
          ) : null}

          {statusLoading && status === null ? (
            <View style={{ paddingVertical: 32, alignItems: "center" }}>
              <ActivityIndicator color={theme.brand} />
            </View>
          ) : !hasPassphrase ? (
            <View
              testID="vault-no-passphrase"
              style={{
                backgroundColor: theme.card,
                borderRadius: 16,
                padding: 18,
                gap: 12,
              }}
            >
              <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>
                {t("vault.noPassphraseHint")}
              </Text>
              <Text
                testID="vault-browser-login-hint"
                style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}
              >
                {t("vault.browserLoginHint")}
              </Text>
              <Pressable
                testID="vault-open-browser"
                onPress={openInBrowser}
                style={{
                  backgroundColor: theme.brand,
                  borderRadius: 12,
                  paddingVertical: 12,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 15 }}>
                  {t("vault.openInBrowser")}
                </Text>
              </Pressable>
              <Pressable
                testID="vault-retry-status"
                onPress={() => void loadStatus()}
                style={{
                  borderRadius: 12,
                  paddingVertical: 10,
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <Text style={{ color: theme.text, fontWeight: "600", fontSize: 14 }}>
                  {t("vault.retryStatus")}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View
              style={{
                backgroundColor: theme.card,
                borderRadius: 16,
                padding: 18,
                gap: 16,
              }}
            >
              {showGestureOption ? (
                <View
                  style={{
                    flexDirection: "row",
                    backgroundColor: theme.background,
                    borderRadius: 12,
                    padding: 4,
                    gap: 4,
                  }}
                >
                  <Pressable
                    testID="vault-mode-gesture"
                    onPress={() => {
                      setErrorMessage(null);
                      setUnlockMode("gesture");
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: 9,
                      alignItems: "center",
                      backgroundColor: unlockMode === "gesture" ? theme.brand : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: unlockMode === "gesture" ? "#ffffff" : theme.muted,
                        fontWeight: "600",
                        fontSize: 13,
                      }}
                    >
                      {t("vault.unlockByGesture")}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="vault-mode-passphrase"
                    onPress={() => {
                      setErrorMessage(null);
                      setUnlockMode("passphrase");
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: 9,
                      alignItems: "center",
                      backgroundColor: unlockMode === "passphrase" ? theme.brand : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: unlockMode === "passphrase" ? "#ffffff" : theme.muted,
                        fontWeight: "600",
                        fontSize: 13,
                      }}
                    >
                      {t("vault.unlockByPassphrase")}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {showGestureOption && unlockMode === "gesture" ? (
                <VaultGesturePad
                  disabled={unlocking}
                  onComplete={handleGestureComplete}
                  onTooShort={() => setErrorMessage(t("vault.gestureTooShort"))}
                />
              ) : (
                <View style={{ gap: 12 }}>
                  <Text style={{ color: theme.muted, fontSize: 13 }}>{t("vault.passphraseLabel")}</Text>
                  <TextInput
                    testID="vault-passphrase-input"
                    value={passphrase}
                    onChangeText={setPassphrase}
                    placeholder={t("vault.passphrasePlaceholder")}
                    placeholderTextColor={theme.muted}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={handlePassphraseSubmit}
                    style={{
                      borderWidth: 1,
                      borderColor: theme.border,
                      backgroundColor: theme.background,
                      color: theme.text,
                      borderRadius: 12,
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      fontSize: 16,
                    }}
                  />
                  <Pressable
                    testID="vault-unlock-submit"
                    disabled={unlocking || passphrase.length === 0}
                    onPress={handlePassphraseSubmit}
                    style={{
                      backgroundColor: theme.brand,
                      opacity: unlocking || passphrase.length === 0 ? 0.55 : 1,
                      borderRadius: 12,
                      paddingVertical: 13,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 15 }}>
                      {unlocking ? t("vault.unlocking") : t("vault.unlock")}
                    </Text>
                  </Pressable>
                </View>
              )}

              <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}>
                {t("vault.autoLockNote")}
              </Text>

              <Text
                testID="vault-browser-login-hint"
                style={{ color: theme.muted, fontSize: 12, lineHeight: 18 }}
              >
                {t("vault.browserLoginHint")}
              </Text>

              <Pressable
                testID="vault-open-browser"
                onPress={openInBrowser}
                style={{ alignSelf: "center", paddingVertical: 6 }}
              >
                <Text style={{ color: theme.brand, fontSize: 13, fontWeight: "600" }}>
                  {t("vault.openInBrowser")}
                </Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
      ) : (
        <MediaSourceProvider value={mediaSource}>
          <View style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10, gap: 10 }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
              >
                <Pressable
                  testID="vault-scope-all"
                  onPress={() => setScope("all")}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 999,
                    backgroundColor: scope === "all" ? theme.brand : theme.card,
                  }}
                >
                  <Text
                    style={{
                      color: scope === "all" ? "#ffffff" : theme.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {t("vault.scopeAll")}
                  </Text>
                </Pressable>
                {albums.map((album) => {
                  const active = scope === album.id;
                  return (
                    <Pressable
                      key={album.id}
                      testID={`vault-scope-album-${album.id}`}
                      onPress={() => setScope(album.id)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: active ? theme.brand : theme.card,
                      }}
                    >
                      <Text
                        style={{
                          color: active ? "#ffffff" : theme.text,
                          fontSize: 13,
                          fontWeight: "600",
                        }}
                      >
                        {`${album.title} (${album.item_count})`}
                      </Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  testID="vault-scope-trash"
                  onPress={() => setScope("trash")}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 999,
                    backgroundColor: scope === "trash" ? theme.danger : theme.card,
                  }}
                >
                  <Text
                    style={{
                      color: scope === "trash" ? "#ffffff" : theme.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {t("vault.scopeTrash")}
                  </Text>
                </Pressable>
              </ScrollView>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {(
                    [
                      { key: "all", testID: "vault-filter-all", label: t("vault.filterAll") },
                      { key: "photo", testID: "vault-filter-photo", label: t("vault.filterPhotos") },
                      { key: "video", testID: "vault-filter-video", label: t("vault.filterVideos") },
                    ] as const
                  ).map((opt) => {
                    const active = mediaFilter === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        testID={opt.testID}
                        onPress={() => setMediaFilter(opt.key)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 10,
                          backgroundColor: active ? theme.brand : theme.card,
                        }}
                      >
                        <Text
                          style={{
                            color: active ? "#ffffff" : theme.muted,
                            fontSize: 12,
                            fontWeight: "600",
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {!inTrash ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      testID="vault-reels-button"
                      accessibilityRole="button"
                      onPress={() => {
                        renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
                        setReelsOpen(true);
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 10,
                        backgroundColor: theme.brand,
                      }}
                    >
                      <Icon name="play" size={14} color="#ffffff" />
                      <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "600" }}>
                        {t("vault.reelsButton")}
                      </Text>
                    </Pressable>
                    <View
                      style={{
                        flexDirection: "row",
                        backgroundColor: theme.card,
                        borderRadius: 10,
                        padding: 3,
                        gap: 3,
                      }}
                    >
                      <Pressable
                        testID="vault-mode-timeline"
                        onPress={() => setBrowseMode("timeline")}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: browseMode === "timeline" ? theme.brand : "transparent",
                        }}
                      >
                        <Text
                          style={{
                            color: browseMode === "timeline" ? "#ffffff" : theme.muted,
                            fontSize: 12,
                            fontWeight: "600",
                          }}
                        >
                          {t("vault.modeTimeline")}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="vault-mode-names"
                        onPress={() => setBrowseMode("names")}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                          backgroundColor: browseMode === "names" ? theme.brand : "transparent",
                        }}
                      >
                        <Text
                          style={{
                            color: browseMode === "names" ? "#ffffff" : theme.muted,
                            fontSize: 12,
                            fontWeight: "600",
                          }}
                        >
                          {t("vault.modeNames")}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>

              <View
                style={{
                  backgroundColor: theme.card,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                }}
              >
                <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17 }}>
                  {useItemSource ? t("vault.timelineHint") : t("vault.pulloutHint")}
                </Text>
              </View>

              {noticeMessage ? (
                <View
                  testID="vault-notice-banner"
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    backgroundColor: theme.card,
                    borderWidth: 1,
                    borderColor: theme.border,
                  }}
                >
                  <Text style={{ color: theme.brand, fontSize: 13 }}>{noticeMessage}</Text>
                </View>
              ) : null}

              {errorMessage ? (
                <View
                  testID="vault-error-banner"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: 10,
                    borderRadius: 10,
                    backgroundColor: theme.card,
                    borderWidth: 1,
                    borderColor: theme.danger,
                  }}
                >
                  <Text style={{ flex: 1, color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
                  {canRetryLoad ? (
                    <Pressable
                      testID="vault-retry-load"
                      onPress={() => setRefreshSeq((n) => n + 1)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 8,
                        backgroundColor: theme.background,
                      }}
                    >
                      <Text style={{ color: theme.text, fontSize: 12, fontWeight: "600" }}>
                        {t("vault.retry")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  backgroundColor: theme.card,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <Icon name="search" size={18} color={theme.muted} />
                <TextInput
                  testID="vault-name-search"
                  value={searchInput}
                  onChangeText={setSearchInput}
                  placeholder={t("vault.searchPlaceholder")}
                  placeholderTextColor={theme.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={{
                    flex: 1,
                    color: theme.text,
                    paddingVertical: 10,
                    fontSize: 15,
                  }}
                />
                {searchInput.length > 0 ? (
                  <Pressable
                    testID="vault-name-search-clear"
                    onPress={() => setSearchInput("")}
                    hitSlop={8}
                  >
                    <Icon name="clear" size={18} color={theme.muted} />
                  </Pressable>
                ) : null}
              </View>

              <Text testID="vault-name-count" style={{ color: theme.muted, fontSize: 12 }}>
                {t("vault.itemCount", { count: displayCount })}
              </Text>
            </View>

            {listLoading && displayCount === 0 ? (
              <View style={{ paddingTop: 36, alignItems: "center", gap: 10 }}>
                <ActivityIndicator color={theme.brand} />
                <Text style={{ color: theme.muted, fontSize: 13 }}>
                  {useItemSource ? t("vault.loadingItems") : t("vault.loadingNames")}
                </Text>
              </View>
            ) : useItemSource ? (
              <View style={{ flex: 1 }}>
                <TimelineList
                  testID="vault-timeline-list"
                  items={timelineItems}
                  serverAddress={doorOrigin ?? serverUrl}
                  accessToken={null}
                  headers={mediaSource.headers}
                  cachePolicy={mediaSource.cachePolicy}
                  disableLocalDb={true}
                  selectionActive={selectionActive}
                  isSelected={isSelected}
                  onPressItem={handlePressTimelineItem}
                  onLongPressItem={handleLongPressTimelineItem}
                  onToggleDay={handleToggleTimelineDay}
                  onScrollActivity={handleTimelineScrollActivity}
                  onEndReached={handleTimelineEndReached}
                  ListEmptyComponent={timelineEmptyComponent}
                />
              </View>
            ) : (
              <FlatList
                key="names"
                testID="vault-name-list"
                data={filteredNames}
                keyExtractor={(item) => String(item.id)}
                contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 8 }}
                ListEmptyComponent={
                  <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
                    <Text style={{ color: theme.muted, fontSize: 14 }}>
                      {debouncedQuery ? t("vault.noMatch") : t("vault.emptyNames")}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const isPulling = pullingId === item.id;
                  const meta = [
                    item.media_type === "video" ? t("vault.video") : t("vault.photo"),
                    formatBytes(item.size),
                    formatShortDate(item.created_at, { locale: i18n.language }),
                  ]
                    .filter(Boolean)
                    .join(" · ");

                  return (
                    <Pressable
                      testID={`vault-name-row-${item.id}`}
                      disabled={pullingId !== null}
                      onPress={() => handlePullItem(item.id)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        paddingHorizontal: 14,
                        paddingVertical: 12,
                        borderRadius: 14,
                        backgroundColor: theme.card,
                      }}
                    >
                      <Icon
                        name={item.media_type === "video" ? "video" : "photo"}
                        size={20}
                        color={theme.brand}
                      />
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>
                          {item.name}
                        </Text>
                        <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>
                          {meta}
                        </Text>
                      </View>
                      {isPulling ? (
                        <ActivityIndicator size="small" color={theme.brand} />
                      ) : (
                        <Text style={{ color: theme.brand, fontSize: 13, fontWeight: "600" }}>
                          {t("vault.pullView")}
                        </Text>
                      )}
                    </Pressable>
                  );
                }}
              />
            )}

            {selectionActive && !viewerOpen && !reelsOpen ? (
              <SelectionActionBar
                count={selectionCount}
                isOnline={true}
                onCancel={clearSelection}
                onSelectAll={() => selectAllSelection(sortedFilteredItems.map((i) => i.id))}
                actions={selectionActions}
              />
            ) : null}
          </View>
        </MediaSourceProvider>
      )}

      {reelsOpen && grant ? (
        <View
          testID="vault-reels-overlay"
          style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", zIndex: 45 }]}
        >
          <ReelsScreen
            disableLocalDb={true}
            allowAddToAlbum={false}
            allowFavorite={false}
            allowOrientationFilter={false}
            cachePolicy={mediaSource.cachePolicy}
            headers={mediaSource.headers}
            customFetcher={fetchVaultReelsBatch}
            resolveVideoUri={resolveReelsVideoUri}
            resolvePosterUri={resolveReelsPosterUri}
            onTrashItem={async (entry) => {
              const ok = await runTrashItems([Number(entry.photo.id)], true);
              if (!ok) throw new Error("vault_trash_failed");
            }}
            onActivity={() => renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS)}
            onClose={handleCloseReels}
          />
        </View>
      ) : null}

      {viewerState && grant ? (
        <VaultMediaViewer
          items={viewerState.items}
          initialIndex={viewerState.initialIndex}
          inTrash={inTrash}
          mediaSource={mediaSource}
          busy={actionBusy}
          onClose={closeViewer}
          onLock={() => lockSession("manual")}
          onActivity={() => renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS)}
          onTrash={(item) => void runTrashItems([item.id], true)}
          onRestore={(item) => void runTrashItems([item.id], false)}
          onMoveOut={(item) => confirmMoveOut([item.id])}
          onPurge={(item) => confirmPurge([item.id])}
        />
      ) : null}
    </SafeAreaView>
  );
}
