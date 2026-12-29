import { useCallback, useEffect, useRef, useState } from "react";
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
  type VaultItem,
  type VaultNameEntry,
  type VaultStatus,
} from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { ScreenHeader } from "@/components/ScreenHeader";
import { VaultGesturePad } from "@/features/vault/VaultGesturePad";
import { VaultPulledViewer } from "@/features/vault/VaultPulledViewer";
import { privateDoorUrl, VAULT_GRANT_TTL_MS } from "@/features/vault/privateDoor";
import { apiClient, privateDoorApiClient, serverAddress } from "@/lib/apiClient";
import { formatBytes, formatShortDate } from "@/lib/format";
import { useTheme } from "@/theme";

type UnlockMethod = "passphrase" | "gesture";
type LockReason = "manual" | "timeout" | "background" | "expired_403" | "unmount";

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

/**
 * Native in-app private space (port 8001):
 * - Ephemeral in-memory unlock grant & results only (never persisted or cached).
 * - Unlocked view shows a pure-text name list/search without thumbnails.
 * - Tapping one entry mints a single no-store signed URL for on-demand viewing.
 * - Exiting the viewer, timing out, or backgrounding immediately clears memory and locks.
 */
export function VaultScreen({
  mainClient = apiClient,
  privateClient = privateDoorApiClient,
  getServerUrl = serverAddress,
}: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();

  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [grant, setGrant] = useState<string | null>(null);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [unlockMode, setUnlockMode] = useState<UnlockMethod>("passphrase");
  const [passphrase, setPassphrase] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [names, setNames] = useState<VaultNameEntry[]>([]);
  const [namesLoading, setNamesLoading] = useState(false);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [pulledItem, setPulledItem] = useState<VaultItem | null>(null);

  const grantRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const pullSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const clearMemoryImageCache = useCallback(() => {
    void Image.clearMemoryCache?.().catch(() => undefined);
  }, []);

  const lockSession = useCallback(
    (reason: LockReason) => {
      const prevGrant = grantRef.current;
      grantRef.current = null;
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      clearMemoryImageCache();

      if (prevGrant) {
        void endpoints.lockVault(privateClient, prevGrant).catch(() => undefined);
      }

      if (!mountedRef.current || reason === "unmount") return;

      setGrant(null);
      setExpiresAtMs(null);
      setNames([]);
      setNamesLoading(false);
      setSearchInput("");
      setDebouncedQuery("");
      setPulledItem(null);
      setPullingId(null);
      setPassphrase("");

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

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await endpoints.fetchVaultStatus(mainClient);
      if (!mountedRef.current) return;
      setStatus(next);
      if (!next.gesture_enabled) {
        setUnlockMode("passphrase");
      } else if (next.default_unlock_method === "gesture") {
        setUnlockMode("gesture");
      }
    } catch {
      if (!mountedRef.current) return;
      setStatus(null);
    } finally {
      if (mountedRef.current) setStatusLoading(false);
    }
  }, [mainClient]);

  useEffect(() => {
    mountedRef.current = true;
    void loadStatus();
    return () => {
      mountedRef.current = false;
      lockSession("unmount");
    };
  }, [loadStatus, lockSession]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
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

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!grant) return;
    const seq = ++requestSeqRef.current;
    setNamesLoading(true);
    setErrorMessage(null);

    void endpoints
      .fetchVaultNames(privateClient, grant, { query: debouncedQuery })
      .then((res) => {
        if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
        setNames(res.results);
        setExpiresAtMs(Date.now() + VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || requestSeqRef.current !== seq || grantRef.current !== grant) return;
        if (error instanceof ApiError && error.status === 403) {
          const isLanOnly = error.serverCode === "private_door_lan_only";
          lockSession(isLanOnly ? "manual" : "expired_403");
          if (isLanOnly) setErrorMessage(mapVaultError(error, t));
          return;
        }
        setErrorMessage(mapVaultError(error, t));
      })
      .finally(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setNamesLoading(false);
        }
      });
  }, [debouncedQuery, grant, lockSession, privateClient, t]);

  const performUnlock = useCallback(
    async (credentials: { passphrase?: string; gesture?: number[] }) => {
      setErrorMessage(null);
      setNoticeMessage(null);
      setUnlocking(true);
      try {
        const res = await endpoints.unlockVault(privateClient, credentials);
        if (!mountedRef.current) return;
        grantRef.current = res.token;
        setPassphrase("");
        setGrant(res.token);
        setExpiresAtMs(parseExpiryMs(res.expires_at));
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setErrorMessage(mapVaultError(error, t));
      } finally {
        if (mountedRef.current) setUnlocking(false);
      }
    },
    [privateClient, t]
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
    (entry: VaultNameEntry) => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return;
      const seq = ++pullSeqRef.current;
      setPullingId(entry.id);
      setErrorMessage(null);

      void endpoints
        .pullVaultItem(privateClient, entry.id, activeGrant)
        .then((item) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          setPulledItem(item);
          setExpiresAtMs(Date.now() + VAULT_GRANT_TTL_MS);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          if (error instanceof ApiError && error.status === 403) {
            const isLanOnly = error.serverCode === "private_door_lan_only";
            lockSession(isLanOnly ? "manual" : "expired_403");
            if (isLanOnly) setErrorMessage(mapVaultError(error, t));
            return;
          }
          setErrorMessage(mapVaultError(error, t));
        })
        .finally(() => {
          if (mountedRef.current && pullSeqRef.current === seq) {
            setPullingId(null);
          }
        });
    },
    [lockSession, privateClient, t]
  );

  const closePulledViewer = useCallback(() => {
    pullSeqRef.current += 1;
    setPulledItem(null);
    setPullingId(null);
    clearMemoryImageCache();
  }, [clearMemoryImageCache]);

  const openInBrowser = () => {
    const url = privateDoorUrl(getServerUrl());
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
  };

  const isUnlocked = grant !== null;
  const showGestureOption = status === null || status.gesture_enabled;
  const hasPassphrase = status?.has_passphrase !== false;

  return (
    <SafeAreaView testID="vault-screen" style={{ flex: 1, backgroundColor: theme.background }}>
      <ScreenHeader
        testID="vault-screen-title"
        title={t("vault.title")}
        subtitle={t("vault.portBadge")}
        fallback="/albums"
        closeIcon
        right={
          isUnlocked ? (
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
                marginRight: 4,
              }}
            >
              <Icon name="lock" size={16} color={theme.text} />
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>{t("vault.lock")}</Text>
            </Pressable>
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
            <View
              style={{
                backgroundColor: theme.card,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            >
              <Text style={{ color: theme.muted, fontSize: 12, lineHeight: 17 }}>
                {t("vault.pulloutHint")}
              </Text>
            </View>

            {errorMessage ? (
              <View
                testID="vault-error-banner"
                style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: theme.card,
                  borderWidth: 1,
                  borderColor: theme.danger,
                }}
              >
                <Text style={{ color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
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
              {t("vault.itemCount", { count: names.length })}
            </Text>
          </View>

          {namesLoading && names.length === 0 ? (
            <View style={{ paddingTop: 36, alignItems: "center", gap: 10 }}>
              <ActivityIndicator color={theme.brand} />
              <Text style={{ color: theme.muted, fontSize: 13 }}>{t("vault.loadingNames")}</Text>
            </View>
          ) : (
            <FlatList
              testID="vault-name-list"
              data={names}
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
                    onPress={() => handlePullItem(item)}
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
          item={pulledItem}
          grant={grant}
          serverUrl={getServerUrl()}
          onClose={closePulledViewer}
          onLock={() => lockSession("manual")}
        />
      ) : null}
    </SafeAreaView>
  );
}
