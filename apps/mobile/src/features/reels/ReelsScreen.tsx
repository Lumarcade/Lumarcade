import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  Text,
  View,
  type ViewToken,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsFocused } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  bigThumbnailUrl,
  mediaHeaders,
  useUserSelfDetailsQuery,
  videoUrl,
  type PigPhoto,
} from "@librephotos/api-client";
import { AlbumPickerSheet } from "@/components/AlbumPickerSheet";
import { Icon } from "@/components/Icon";
import { useAccessToken } from "@/hooks/use-access-token";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { serverAddress } from "@/lib/apiClient";
import { useMutations, type MutationActions } from "@/mutations/useMutations";
import { useAuthStore } from "@/stores/auth";
import { useToastStore } from "@/stores/toasts";
import { useTheme } from "@/theme";
import {
  computeTrimCount,
  createPositionStore,
  loadAutoAdvance,
  loadPlaybackRate,
  nextPlaybackRate,
  saveAutoAdvance,
  savePlaybackRate,
  type ReelsPlaybackRate,
} from "./reelsPlayback";
import { useReelsQueue, type ReelsBatchFetcher, type ReelsEntry, type RoamOrientation } from "./useReelsQueue";
import { ReelsVideoItem } from "./ReelsVideoItem";

const ORIENTATIONS: readonly RoamOrientation[] = ["all", "portrait", "landscape"];
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 65 };
const AUTO_ADVANCE_SECONDS = 3;

export type ReelsScreenProps = {
  customFetcher?: ReelsBatchFetcher;
  headers?: Record<string, string>;
  cachePolicy?: "disk" | "none";
  resolveVideoUri?: (photo: PigPhoto) => string;
  resolvePosterUri?: (photo: PigPhoto) => string;
  allowAddToAlbum?: boolean;
  disableLocalDb?: boolean;
  allowFavorite?: boolean;
  allowOrientationFilter?: boolean;
  onTrashItem?: (entry: ReelsEntry) => Promise<void> | void;
  onClose?: () => void;
  onActivity?: () => void;
};

export function ReelsScreen(props: ReelsScreenProps = {}) {
  if (props.disableLocalDb) {
    return <ReelsScreenCore {...props} mutations={null} favoriteThreshold={4} />;
  }
  return <MainReelsScreen {...props} />;
}

function MainReelsScreen(props: ReelsScreenProps) {
  const mutations = useMutations();
  const userId = useAuthStore((s) => s.userId);
  const user = useUserSelfDetailsQuery(userId ?? undefined);
  const favoriteThreshold = user.data?.favorite_min_rating ?? 4;
  return <ReelsScreenCore {...props} mutations={mutations} favoriteThreshold={favoriteThreshold} />;
}

function ReelsScreenCore({
  customFetcher,
  headers: customHeaders,
  cachePolicy = "disk",
  resolveVideoUri,
  resolvePosterUri,
  allowAddToAlbum = true,
  disableLocalDb = false,
  allowFavorite = !disableLocalDb,
  allowOrientationFilter = true,
  onTrashItem,
  onClose,
  onActivity,
  mutations,
  favoriteThreshold,
}: ReelsScreenProps & {
  mutations: MutationActions | null;
  favoriteThreshold: number;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const isOnline = useOnlineStatus();
  const token = useAccessToken();
  const base = serverAddress();
  const pushToast = useToastStore((s) => s.push);

  const [orientation, setOrientation] = useState<RoamOrientation>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<ReelsPlaybackRate>(() =>
    disableLocalDb ? 1 : loadPlaybackRate()
  );
  const [muted, setMuted] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(() =>
    disableLocalDb ? false : loadAutoAdvance()
  );
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [albumEntry, setAlbumEntry] = useState<ReelsEntry | null>(null);
  const [appActive, setAppActive] = useState(
    AppState.currentState !== "background" && AppState.currentState !== "inactive"
  );
  const [pageHeight, setPageHeight] = useState(0);
  const [infoEntry, setInfoEntry] = useState<ReelsEntry | null>(null);

  const { width, height: windowHeight } = useWindowDimensions();
  const itemHeight = pageHeight > 0 ? pageHeight : windowHeight;
  const listRef = useRef<FlatList<ReelsEntry>>(null);
  const positionStoreRef = useRef(createPositionStore());
  const onActivityRef = useRef(onActivity);
  onActivityRef.current = onActivity;

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => sub?.remove();
  }, []);

  const queue = useReelsQueue(orientation, activeIndex, isOnline, customFetcher);
  const derivedHeaders = useMemo(() => mediaHeaders(token), [token]);
  const headers = customHeaders ?? derivedHeaders;

  // Keep memory bounded during long sessions by trimming the oldest head items.
  useEffect(() => {
    const drop = computeTrimCount(queue.items.length, activeIndex);
    if (drop > 0) {
      queue.trimStart(drop);
      setActiveIndex((prev) => Math.max(0, prev - drop));
    }
  }, [queue, activeIndex]);

  const handleCycleRate = useCallback(() => {
    onActivityRef.current?.();
    setPlaybackRate((prev) => {
      const next = nextPlaybackRate(prev);
      if (!disableLocalDb) savePlaybackRate(next);
      return next;
    });
  }, [disableLocalDb]);

  const handleToggleMute = useCallback(() => {
    onActivityRef.current?.();
    setMuted((prev) => !prev);
  }, []);

  const handleToggleAutoAdvance = useCallback(() => {
    onActivityRef.current?.();
    setAutoAdvance((prev) => {
      const next = !prev;
      if (!disableLocalDb) saveAutoAdvance(next);
      if (!next) setCountdownSeconds(null);
      return next;
    });
  }, [disableLocalDb]);

  const handleCancelCountdown = useCallback(() => {
    setCountdownSeconds(null);
  }, []);

  const handleVideoEnded = useCallback(() => {
    if (!autoAdvance) return;
    if (activeIndex + 1 >= queue.items.length) return;
    setCountdownSeconds(AUTO_ADVANCE_SECONDS);
  }, [activeIndex, autoAdvance, queue.items.length]);

  useEffect(() => {
    if (countdownSeconds === null) return;
    if (countdownSeconds <= 0) {
      setCountdownSeconds(null);
      const next = activeIndex + 1;
      if (next < queue.items.length) {
        setActiveIndex(next);
        listRef.current?.scrollToIndex({ index: next, animated: true });
      }
      return;
    }
    const timer = setTimeout(() => {
      setCountdownSeconds((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [activeIndex, countdownSeconds, queue.items.length]);

  useEffect(() => {
    setCountdownSeconds(null);
  }, [activeIndex]);

  const handleSavePosition = useCallback((hash: string, seconds: number) => {
    positionStoreRef.current.set(hash, seconds);
  }, []);

  const handleToggleFavorite = useCallback(
    async (entry: ReelsEntry) => {
      if (!mutations) return;
      const hash = entry.photo.image_hash || entry.photo.id;
      const wasFav = (entry.photo.rating ?? 0) >= favoriteThreshold;
      const nextFav = !wasFav;
      queue.updateRating(hash, nextFav ? favoriteThreshold : 0);
      try {
        await mutations.favorite([hash], nextFav);
      } catch {
        queue.updateRating(hash, entry.photo.rating ?? 0);
        pushToast({ level: "error", message: t("common.error") });
      }
    },
    [favoriteThreshold, mutations, pushToast, queue, t]
  );

  const handleTrash = useCallback(
    (entry: ReelsEntry) => {
      const hash = entry.photo.image_hash || entry.photo.id;
      Alert.alert(t("reels.trashTitle"), t("reels.trashBody"), [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("selection.trash"),
          style: "destructive",
          onPress: () => {
            onActivityRef.current?.();
            if (onTrashItem) {
              void Promise.resolve(onTrashItem(entry))
                .then(() => {
                  positionStoreRef.current.clear(hash);
                  queue.removeItem(entry.key);
                })
                .catch(() => {
                  pushToast({ level: "error", message: t("common.error") });
                });
              return;
            }
            if (!mutations) return;
            void mutations
              .trash([hash], true)
              .then(() => {
                positionStoreRef.current.clear(hash);
                queue.removeItem(entry.key);
                pushToast({ level: "info", message: t("reels.trashed") });
              })
              .catch(() => {
                pushToast({ level: "error", message: t("common.error") });
              });
          },
        },
      ]);
    },
    [mutations, onTrashItem, pushToast, queue, t]
  );

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<ReelsEntry>[] }) => {
    const first = viewableItems[0];
    if (first && first.index != null) {
      setActiveIndex(first.index);
      onActivityRef.current?.();
    }
  }).current;

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (itemHeight <= 0) return;
      const next = Math.max(
        0,
        Math.min(queue.items.length - 1, Math.round(e.nativeEvent.contentOffset.y / itemHeight))
      );
      setActiveIndex(next);
      onActivityRef.current?.();
    },
    [itemHeight, queue.items.length]
  );

  const canPlay = isFocused && appActive;

  return (
    <View
      testID="reels-screen"
      style={{ flex: 1, backgroundColor: "#000" }}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0 && h !== pageHeight) setPageHeight(h);
      }}
    >
      {onClose ? (
        <Pressable
          testID="reels-close"
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
          onPress={onClose}
          hitSlop={8}
          style={{
            position: "absolute",
            top: insets.top + 8,
            left: 12,
            zIndex: 20,
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: "rgba(0,0,0,0.55)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="close" size={24} color="#ffffff" />
        </Pressable>
      ) : null}

      {/* Top orientation filter bar */}
      {allowOrientationFilter ? (
        <View
          style={{
            position: "absolute",
            top: insets.top + 8,
            left: 0,
            right: 0,
            zIndex: 10,
            flexDirection: "row",
            justifyContent: "center",
            gap: 8,
          }}
        >
          {ORIENTATIONS.map((mode) => {
            const selected = orientation === mode;
            return (
              <Pressable
                key={mode}
                testID={`reels-filter-${mode}`}
                onPress={() => {
                  setOrientation(mode);
                  setActiveIndex(0);
                }}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  borderRadius: 16,
                  backgroundColor: selected ? theme.brand : "rgba(0,0,0,0.55)",
                  borderWidth: 1,
                  borderColor: selected ? theme.brand : "rgba(255,255,255,0.22)",
                }}
              >
                <Text style={{ color: "#fff", fontSize: 13, fontWeight: selected ? "700" : "500" }}>
                  {t(`reels.orientation.${mode}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {!isOnline && queue.items.length === 0 ? (
        <CenterMessage testID="reels-offline" title={t("common.offline")} subtitle={t("offline.needsConnection")} />
      ) : queue.isInitialLoading ? (
        <View testID="reels-loading" style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator size="large" color="#fff" />
        </View>
      ) : queue.error && queue.items.length === 0 ? (
        <CenterMessage
          testID="reels-error"
          title={t("common.loadFailed")}
          actionLabel={t("common.retry")}
          onAction={queue.retry}
        />
      ) : queue.items.length === 0 ? (
        <CenterMessage
          testID="reels-empty"
          title={t("reels.emptyTitle")}
          subtitle={t("reels.emptySubtitle")}
          actionLabel={t("common.retry")}
          onAction={queue.retry}
        />
      ) : (
        <FlatList
          ref={listRef}
          testID="reels-list"
          data={queue.items}
          keyExtractor={(item) => item.key}
          disableIntervalMomentum
          snapToInterval={itemHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={2}
          viewabilityConfig={VIEWABILITY_CONFIG}
          onViewableItemsChanged={onViewableItemsChanged}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          getItemLayout={(_, index) => ({ length: itemHeight, offset: itemHeight * index, index })}
          renderItem={({ item, index }) => {
            const hash = item.photo.image_hash || item.photo.id;
            const isCurrent = index === activeIndex;
            const resolvedVideo = resolveVideoUri ? resolveVideoUri(item.photo) : videoUrl(base, hash);
            const resolvedPoster = resolvePosterUri ? resolvePosterUri(item.photo) : bigThumbnailUrl(base, hash);
            return (
              <ReelsVideoItem
                photo={item.photo}
                videoUri={resolvedVideo}
                posterUri={resolvedPoster}
                headers={headers}
                cachePolicy={cachePolicy}
                width={width}
                height={itemHeight}
                active={canPlay && isCurrent}
                playbackRate={playbackRate}
                muted={muted}
                autoAdvance={autoAdvance}
                countdownSeconds={isCurrent ? countdownSeconds : null}
                initialPosition={positionStoreRef.current.get(hash)}
                isFavorite={(item.photo.rating ?? 0) >= favoriteThreshold}
                onSavePosition={handleSavePosition}
                onToggleFavorite={allowFavorite && mutations ? () => void handleToggleFavorite(item) : undefined}
                onToggleMute={handleToggleMute}
                onToggleAutoAdvance={handleToggleAutoAdvance}
                onCycleRate={handleCycleRate}
                onAddToAlbum={allowAddToAlbum && mutations ? () => setAlbumEntry(item) : undefined}
                onOpenInfo={() => setInfoEntry(item)}
                onTrash={onTrashItem || mutations ? () => handleTrash(item) : undefined}
                onEnded={handleVideoEnded}
                onCancelCountdown={handleCancelCountdown}
              />
            );
          }}
        />
      )}

      <Modal visible={infoEntry !== null} transparent animationType="fade" onRequestClose={() => setInfoEntry(null)}>
        <Pressable
          testID="reels-info-modal"
          onPress={() => setInfoEntry(null)}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" }}
        >
          <View
            style={{
              backgroundColor: theme.card,
              padding: 20,
              paddingBottom: insets.bottom + 20,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              gap: 10,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{t("reels.infoTitle")}</Text>
            <InfoLine label={t("viewer.date")} value={infoEntry?.photo.date ?? t("viewer.withoutTimestamp")} theme={theme} />
            <InfoLine label={t("viewer.location")} value={infoEntry?.photo.location || t("viewer.noLocation")} theme={theme} />
            {infoEntry?.photo.video_length ? (
              <InfoLine label={t("reels.duration")} value={infoEntry.photo.video_length} theme={theme} />
            ) : null}
          </View>
        </Pressable>
      </Modal>

      {allowAddToAlbum && mutations ? (
        <AlbumPickerSheet
          visible={albumEntry !== null}
          onPick={(album) => {
            const entry = albumEntry;
            setAlbumEntry(null);
            if (!entry) return;
            const hash = entry.photo.image_hash || entry.photo.id;
            void mutations.addToAlbum(album.id, album.title, [entry.photo.id], [hash]);
            pushToast({ level: "info", message: t("reels.addedToAlbum", { title: album.title }) });
          }}
          onCreate={(title) => {
            const entry = albumEntry;
            setAlbumEntry(null);
            if (!entry) return;
            void mutations.createAlbum(title, [entry.photo.id]);
            pushToast({ level: "info", message: t("reels.addedToAlbum", { title }) });
          }}
          onCancel={() => setAlbumEntry(null)}
        />
      ) : null}
    </View>
  );
}

function InfoLine({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
      <Text style={{ color: theme.muted, fontSize: 14 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 14, flexShrink: 1, textAlign: "right" }}>{value}</Text>
    </View>
  );
}

function CenterMessage({
  testID,
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  testID: string;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View testID={testID} style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 32, gap: 10 }}>
      <Text style={{ color: "#fff", fontSize: 17, fontWeight: "700", textAlign: "center" }}>{title}</Text>
      {subtitle ? (
        <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 14, textAlign: "center" }}>{subtitle}</Text>
      ) : null}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={{
            marginTop: 8,
            paddingHorizontal: 18,
            paddingVertical: 10,
            borderRadius: 10,
            backgroundColor: "rgba(255,255,255,0.16)",
          }}
        >
          <Text style={{ color: "#fff", fontWeight: "600" }}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
