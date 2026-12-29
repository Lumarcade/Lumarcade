import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Linking,
  Pressable,
  ScrollView,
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
  type ApiClient,
  type VaultAlbum,
  type VaultItem,
  type VaultNameEntry,
  type VaultStatus,
} from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { ScreenHeader } from "@/components/ScreenHeader";
import { VaultGesturePad } from "@/features/vault/VaultGesturePad";
import { VaultPulledViewer } from "@/features/vault/VaultPulledViewer";
import {
  privateDoorHostLabel,
  privateDoorOrigin,
  privateDoorUrl,
  VAULT_GRANT_TTL_MS,
  VAULT_KEEPALIVE_INTERVAL_MS,
  VAULT_PLAYBACK_IDLE_TIMEOUT_MS,
  vaultMediaHeaders,
  vaultMediaUrl,
} from "@/features/vault/privateDoor";
import {
  clearVaultSession,
  getVaultSession,
  setVaultSession,
  touchVaultSession,
} from "@/features/vault/vaultSession";
import { apiClient, privateDoorApiClient, serverAddress } from "@/lib/apiClient";
import { formatBytes, formatShortDate } from "@/lib/format";
import { useTheme } from "@/theme";

type UnlockMethod = "passphrase" | "gesture";
type LockReason = "manual" | "timeout" | "background" | "expired_403";
type VaultScope = "all" | "trash" | number;
type MediaFilter = "all" | "photo" | "video";
type BrowseMode = "list" | "cards";

type Props = {
  mainClient?: ApiClient;
  privateClient?: ApiClient;
  getServerUrl?: () => string;
};

function isVaultItem(entry: VaultItem | VaultNameEntry): entry is VaultItem {
  return "file_url" in entry && "has_thumb" in entry;
}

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

/**
 * Native in-app private space (port 8001):
 * - Ephemeral in-memory unlock grant & results only (never persisted to disk or photo library).
 * - Reuses live in-memory grant across in-app page switches without re-prompting.
 * - Supports album/trash scope, photo/video filter, search, list & card modes, and on-demand pull.
 * - Relaxes foreground timeout during active playback via keep-alive; locks immediately on background/manual lock.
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
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(() => initialSession?.expiresAtMs ?? null);
  const [unlockMode, setUnlockMode] = useState<UnlockMethod>("passphrase");
  const [passphrase, setPassphrase] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canRetryLoad, setCanRetryLoad] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [scope, setScope] = useState<VaultScope>("all");
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [browseMode, setBrowseMode] = useState<BrowseMode>("list");
  const [albums, setAlbums] = useState<VaultAlbum[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [names, setNames] = useState<VaultNameEntry[]>([]);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [pulledItem, setPulledItem] = useState<VaultItem | null>(null);

  const grantRef = useRef<string | null>(initialSession?.token ?? null);
  const requestSeqRef = useRef(0);
  const pullSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const clearMemoryImageCache = useCallback(() => {
    void Image.clearMemoryCache?.().catch(() => undefined);
  }, []);

  const renewSessionWindow = useCallback((ttlMs: number) => {
    const updated = touchVaultSession(ttlMs);
    const nextExpiry = updated ? updated.expiresAtMs : Date.now() + ttlMs;
    if (mountedRef.current) {
      setExpiresAtMs(nextExpiry);
    }
  }, []);

  const lockSession = useCallback(
    (reason: LockReason) => {
      const prevGrant = grantRef.current;
      grantRef.current = null;
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      clearVaultSession();
      clearMemoryImageCache();

      if (prevGrant) {
        void endpoints.lockVault(privateClient, prevGrant).catch(() => undefined);
      }

      if (!mountedRef.current) return;

      setGrant(null);
      setExpiresAtMs(null);
      setAlbums([]);
      setNames([]);
      setItems([]);
      setListLoading(false);
      setSearchInput("");
      setDebouncedQuery("");
      setPulledItem(null);
      setPullingId(null);
      setPassphrase("");
      setCanRetryLoad(false);

      if (reason === "timeout") {
        setNoticeMessage(t("vault.lockedByTimeout"));
      } else if (reason === "background") {
        setNoticeMessage(t("vault.lockedByBackground"));
      } else if (reason === "expired_403") {
        setErrorMessage(t("vault.lockedByServer403"));
      }
    },
    [clearMemoryImageCache, privateClient, t]
  );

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
        clearVaultSession();
        grantRef.current = null;
        setGrant(null);
        setExpiresAtMs(null);
        setNoticeMessage(t("vault.lockedByTimeout"));
      }
    } catch {
      if (!mountedRef.current) return;
      setStatus(null);
    } finally {
      if (mountedRef.current) setStatusLoading(false);
    }
  }, [getServerUrl, mainClient, t]);

  useEffect(() => {
    mountedRef.current = true;
    void loadStatus();
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      clearMemoryImageCache();
    };
  }, [clearMemoryImageCache, loadStatus]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background") {
        lockSession("background");
      }
    });
    return () => sub.remove();
  }, [lockSession]);

  useEffect(() => {
    if (!grant || expiresAtMs === null) return;
    const delayMs = Math.max(0, expiresAtMs - Date.now());
    const timer = setTimeout(() => {
      lockSession("timeout");
    }, delayMs);
    return () => clearTimeout(timer);
  }, [expiresAtMs, grant, lockSession]);

  // Foreground keep-alive while viewing/streaming a pulled item so long playback does not get kicked.
  useEffect(() => {
    if (!grant || !pulledItem) return;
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
  }, [grant, lockSession, privateClient, pulledItem, renewSessionWindow]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Load album list once unlocked (gracefully degrades if server returns non-403 error).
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

  // Load active scope items (list mode uses pure-text /vault/names/; cards/trash use full items).
  useEffect(() => {
    if (!grant) return;
    const seq = ++requestSeqRef.current;
    const selectedAlbumId = typeof scope === "number" ? scope : null;
    const inTrash = scope === "trash";
    const useGridItems = inTrash || browseMode === "cards";

    setListLoading(true);
    setErrorMessage(null);
    setCanRetryLoad(false);

    if (useGridItems) {
      const request = inTrash
        ? endpoints.fetchVaultTrashedItems(privateClient, grant)
        : selectedAlbumId !== null
          ? endpoints.fetchVaultAlbumItems(privateClient, selectedAlbumId, grant)
          : endpoints.fetchVaultItems(privateClient, grant);

      void request
        .then((res) => {
          if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
          setItems(res);
          renewSessionWindow(VAULT_GRANT_TTL_MS);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
          handleApiError(error, { allowRetry: true });
        })
        .finally(() => {
          if (mountedRef.current && requestSeqRef.current === seq) {
            setListLoading(false);
          }
        });
      return;
    }

    void endpoints
      .fetchVaultNames(privateClient, grant, { query: debouncedQuery, albumId: selectedAlbumId })
      .then((res) => {
        if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
        setNames(res.results);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setListLoading(false);
        }
      });
  }, [browseMode, debouncedQuery, grant, handleApiError, privateClient, refreshSeq, renewSessionWindow, scope]);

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
        setVaultSession({ token: res.token, doorOrigin: origin, expiresAtMs: expiryMs });
        setPassphrase("");
        setGrant(res.token);
        setExpiresAtMs(expiryMs);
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
          setPulledItem(item);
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

  const closePulledViewer = useCallback(() => {
    pullSeqRef.current += 1;
    setPulledItem(null);
    setPullingId(null);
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

  const filteredItems = useMemo(() => {
    const q = debouncedQuery.toLowerCase();
    return items.filter((item) => {
      if (mediaFilter !== "all" && item.media_type !== mediaFilter) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [debouncedQuery, items, mediaFilter]);

  const inTrash = scope === "trash";
  const isCardGrid = browseMode === "cards" && !inTrash;
  const useItemSource = inTrash || browseMode === "cards";
  const displayCount = useItemSource ? filteredItems.length : filteredNames.length;

  const activeViewerIndex = useMemo(() => {
    if (!pulledItem || !useItemSource) return -1;
    return filteredItems.findIndex((item) => item.id === pulledItem.id);
  }, [filteredItems, pulledItem, useItemSource]);

  const hasPrev = activeViewerIndex > 0;
  const hasNext = activeViewerIndex >= 0 && activeViewerIndex < filteredItems.length - 1;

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
                testID="vault-open-browser-header"
                accessibilityRole="button"
                accessibilityLabel={t("vault.openInBrowser")}
                onPress={openInBrowser}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: theme.card,
                }}
              >
                <Icon name="link" size={15} color={theme.brand} />
                <Text style={{ color: theme.brand, fontSize: 12, fontWeight: "600" }}>
                  {t("vault.openWebShort")}
                </Text>
              </Pressable>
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

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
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
                    testID="vault-mode-list"
                    onPress={() => setBrowseMode("list")}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 8,
                      backgroundColor: browseMode === "list" ? theme.brand : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: browseMode === "list" ? "#ffffff" : theme.muted,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      {t("vault.modeList")}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID="vault-mode-cards"
                    onPress={() => setBrowseMode("cards")}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 8,
                      backgroundColor: browseMode === "cards" ? theme.brand : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: browseMode === "cards" ? "#ffffff" : theme.muted,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      {t("vault.modeCards")}
                    </Text>
                  </Pressable>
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
                {isCardGrid ? t("vault.cardsHint") : t("vault.pulloutHint")}
              </Text>
            </View>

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
          ) : isCardGrid ? (
            <FlatList
              key="cards"
              testID="vault-card-grid"
              data={filteredItems}
              numColumns={2}
              keyExtractor={(item) => String(item.id)}
              columnWrapperStyle={{ gap: 10 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 10 }}
              ListEmptyComponent={
                <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
                  <Text style={{ color: theme.muted, fontSize: 14 }}>
                    {debouncedQuery ? t("vault.noMatch") : t("vault.emptyNames")}
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const thumbUri =
                  item.has_thumb && item.thumb_url ? vaultMediaUrl(serverUrl, item.thumb_url) : null;
                const headers = grant ? vaultMediaHeaders(grant) : undefined;
                return (
                  <Pressable
                    testID={`vault-card-${item.id}`}
                    onPress={() => {
                      renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
                      setPulledItem(item);
                    }}
                    style={{
                      flex: 1,
                      backgroundColor: theme.card,
                      borderRadius: 14,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        aspectRatio: 1,
                        backgroundColor: theme.background,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {thumbUri && headers ? (
                        <Image
                          testID={`vault-card-thumb-${item.id}`}
                          source={{ uri: thumbUri, headers }}
                          cachePolicy="none"
                          contentFit="cover"
                          style={{ width: "100%", height: "100%" }}
                        />
                      ) : (
                        <Icon
                          name={item.media_type === "video" ? "video" : "photo"}
                          size={28}
                          color={theme.muted}
                        />
                      )}
                      {item.media_type === "video" ? (
                        <View
                          style={{
                            position: "absolute",
                            right: 8,
                            bottom: 8,
                            paddingHorizontal: 6,
                            paddingVertical: 3,
                            borderRadius: 6,
                            backgroundColor: "rgba(0,0,0,0.65)",
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <Icon name="video" size={12} color="#ffffff" />
                          <Text style={{ color: "#ffffff", fontSize: 10, fontWeight: "600" }}>
                            {t("vault.video")}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <View style={{ padding: 10, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
                        {item.name}
                      </Text>
                      <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 11 }}>
                        {formatBytes(item.size)}
                      </Text>
                    </View>
                  </Pressable>
                );
              }}
            />
          ) : (
            <FlatList
              key="list"
              testID="vault-name-list"
              data={useItemSource ? filteredItems : filteredNames}
              keyExtractor={(item) => String(item.id)}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 8 }}
              ListEmptyComponent={
                <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
                  <Text style={{ color: theme.muted, fontSize: 14 }}>
                    {debouncedQuery
                      ? t("vault.noMatch")
                      : inTrash
                        ? t("vault.emptyTrash")
                        : t("vault.emptyNames")}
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
                    onPress={() => {
                      if (useItemSource && isVaultItem(item)) {
                        renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
                        setPulledItem(item);
                      } else {
                        handlePullItem(item.id);
                      }
                    }}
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
        </View>
      )}

      {pulledItem && grant ? (
        <VaultPulledViewer
          key={pulledItem.id}
          item={pulledItem}
          grant={grant}
          serverUrl={serverUrl}
          onClose={closePulledViewer}
          onLock={() => lockSession("manual")}
          onActivity={() => renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS)}
          onRetry={inTrash ? undefined : () => handlePullItem(pulledItem.id)}
          hasPrev={hasPrev}
          hasNext={hasNext}
          onPrev={
            hasPrev
              ? () => {
                  const prev = filteredItems[activeViewerIndex - 1];
                  if (prev) setPulledItem(prev);
                }
              : undefined
          }
          onNext={
            hasNext
              ? () => {
                  const next = filteredItems[activeViewerIndex + 1];
                  if (next) setPulledItem(next);
                }
              : undefined
          }
        />
      ) : null}
    </SafeAreaView>
  );
}
