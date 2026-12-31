import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import type { VaultItem } from "@librephotos/api-client";
import { Icon, type IconName } from "@/components/Icon";
import type { MediaSourceContextValue } from "@/features/mediaSource/MediaSourceContext";
import { MediaPagerViewer } from "@/features/viewer/MediaPagerViewer";

type VaultPagerEntry = {
  key: string;
  item: VaultItem;
};

export type VaultMediaViewerProps = {
  items: readonly VaultItem[];
  initialIndex: number;
  inTrash: boolean;
  mediaSource: MediaSourceContextValue;
  busy?: boolean;
  onClose: () => void;
  onLock: () => void;
  onActivity: () => void;
  onTrash: (item: VaultItem) => void;
  onRestore: (item: VaultItem) => void;
  onMoveOut: (item: VaultItem) => void;
  onPurge: (item: VaultItem) => void;
};

/**
 * Fullscreen gesture-enabled viewer for port 8001 private space.
 * Reuses the wave 1 `MediaPagerViewer` with strict `cachePolicy="none"` and
 * `disablePrefetch={true}` so private media never warms disk caches.
 */
export function VaultMediaViewer({
  items,
  initialIndex,
  inTrash,
  mediaSource,
  busy = false,
  onClose,
  onLock,
  onActivity,
  onTrash,
  onRestore,
  onMoveOut,
  onPurge,
}: VaultMediaViewerProps) {
  const { t } = useTranslation();
  const clampedInitial = items.length > 0 ? Math.max(0, Math.min(items.length - 1, initialIndex)) : 0;
  const [activeIndex, setActiveIndex] = useState(clampedInitial);
  const [chromeVisible, setChromeVisible] = useState(true);

  useEffect(() => {
    if (items.length === 0) {
      onClose();
    }
  }, [items.length, onClose]);

  const clampedIndex = items.length > 0 ? Math.max(0, Math.min(items.length - 1, activeIndex)) : 0;
  const currentItem = items[clampedIndex] ?? null;

  const pagerItems = useMemo<VaultPagerEntry[]>(
    () => items.map((item) => ({ key: String(item.id), item })),
    [items]
  );

  const getMedia = useCallback(
    ({ item }: VaultPagerEntry) => {
      const isVideo = item.media_type === "video";
      return {
        uri: mediaSource.resolveMediaUri(item.file_url, isVideo ? "video" : "image"),
        posterUri: item.has_thumb && item.thumb_url ? mediaSource.resolveThumbUri(item.thumb_url) : null,
        isVideo,
      };
    },
    [mediaSource]
  );

  const handleIndexChange = useCallback(
    (index: number) => {
      setActiveIndex(index);
      onActivity();
    },
    [onActivity]
  );

  const handleTap = useCallback(() => {
    setChromeVisible((v) => !v);
    onActivity();
  }, [onActivity]);

  return (
    <SafeAreaView
      testID="vault-media-viewer"
      style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", zIndex: 50 }]}
    >
      <MediaPagerViewer
        testID="vault-media-pager"
        items={pagerItems}
        initialIndex={clampedInitial}
        activeIndex={clampedIndex}
        cachePolicy="none"
        disablePrefetch={true}
        headers={mediaSource.headers}
        onIndexChange={handleIndexChange}
        onTap={handleTap}
        onDismiss={onClose}
        getMedia={getMedia}
      />

      {chromeVisible ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            paddingTop: 48,
            paddingHorizontal: 12,
            paddingBottom: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: "rgba(0,0,0,0.52)",
          }}
        >
          <Pressable
            testID="vault-viewer-close"
            accessibilityRole="button"
            accessibilityLabel={t("vault.viewerClose")}
            onPress={onClose}
            hitSlop={8}
            style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="close" size={24} color="#ffffff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{ color: "#ffffff", fontSize: 15, fontWeight: "600" }}
            >
              {currentItem?.name ?? ""}
            </Text>
            {items.length > 0 ? (
              <Text style={{ color: "rgba(255,255,255,0.72)", fontSize: 12 }}>
                {`${clampedIndex + 1} / ${items.length}`}
              </Text>
            ) : null}
          </View>
          <Pressable
            testID="vault-viewer-lock"
            accessibilityRole="button"
            accessibilityLabel={t("vault.lock")}
            onPress={onLock}
            hitSlop={8}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: "rgba(255,255,255,0.16)",
            }}
          >
            <Icon name="lock" size={16} color="#ffffff" />
            <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>{t("vault.lock")}</Text>
          </Pressable>
        </View>
      ) : null}

      {chromeVisible && currentItem ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingTop: 10,
            paddingBottom: 28,
            paddingHorizontal: 16,
            flexDirection: "row",
            justifyContent: "space-evenly",
            backgroundColor: "rgba(0,0,0,0.56)",
          }}
        >
          {inTrash ? (
            <>
              <ViewerActionButton
                testID="vault-viewer-restore"
                icon="restore"
                label={t("vault.actionRestore")}
                disabled={busy}
                onPress={() => {
                  onActivity();
                  onRestore(currentItem);
                }}
              />
              <ViewerActionButton
                testID="vault-viewer-purge"
                icon="deleteForever"
                label={t("vault.actionPurge")}
                destructive
                disabled={busy}
                onPress={() => {
                  onActivity();
                  onPurge(currentItem);
                }}
              />
            </>
          ) : (
            <>
              <ViewerActionButton
                testID="vault-viewer-move-out"
                icon="leave"
                label={t("vault.actionMoveOut")}
                disabled={busy}
                onPress={() => {
                  onActivity();
                  onMoveOut(currentItem);
                }}
              />
              <ViewerActionButton
                testID="vault-viewer-trash"
                icon="trash"
                label={t("vault.actionTrash")}
                destructive
                disabled={busy}
                onPress={() => {
                  onActivity();
                  onTrash(currentItem);
                }}
              />
            </>
          )}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function ViewerActionButton({
  testID,
  icon,
  label,
  destructive = false,
  disabled = false,
  onPress,
}: {
  testID: string;
  icon: IconName;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const color = destructive ? "#f87171" : "#ffffff";
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        paddingHorizontal: 18,
        paddingVertical: 8,
        borderRadius: 12,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Icon name={icon} size={22} color={color} />
      <Text style={{ color, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}
