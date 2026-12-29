import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useTranslation } from "react-i18next";
import type { VaultItem } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { vaultMediaHeaders, vaultMediaUrl } from "@/features/vault/privateDoor";

type Props = {
  item: VaultItem;
  grant: string;
  serverUrl: string;
  onClose: () => void;
  onLock: () => void;
  onRetry?: () => void;
  onActivity?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
};

/**
 * Ephemeral single-item viewer for on-demand pulled vault media.
 * Uses port 8001 signed URLs with `X-Vault-Token` and disables all caching.
 */
export function VaultPulledViewer({
  item,
  grant,
  serverUrl,
  onClose,
  onLock,
  onRetry,
  onActivity,
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
}: Props) {
  const { t } = useTranslation();
  const uri = vaultMediaUrl(serverUrl, item.file_url);
  const headers = useMemo(() => vaultMediaHeaders(grant), [grant]);
  const videoSource = useMemo(() => (uri ? { uri, headers } : null), [uri, headers]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const handleRetry = () => {
    onActivity?.();
    setLoadError(false);
    setAttempt((n) => n + 1);
    onRetry?.();
  };

  return (
    <SafeAreaView
      testID="vault-pulled-viewer"
      style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", zIndex: 50 }]}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 10,
          gap: 8,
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
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: "#ffffff", fontSize: 16, fontWeight: "600" }}
        >
          {item.name}
        </Text>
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
            backgroundColor: "rgba(255,255,255,0.14)",
          }}
        >
          <Icon name="lock" size={16} color="#ffffff" />
          <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>{t("vault.lock")}</Text>
        </Pressable>
      </View>

      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        {!uri || loadError ? (
          <View style={{ alignItems: "center", gap: 12, paddingHorizontal: 24 }}>
            <Text
              testID="vault-viewer-error"
              style={{ color: "#f87171", fontSize: 14, textAlign: "center" }}
            >
              {t("vault.viewerError")}
            </Text>
            {uri ? (
              <Pressable
                testID="vault-viewer-retry"
                onPress={handleRetry}
                style={{
                  paddingHorizontal: 16,
                  paddingVertical: 9,
                  borderRadius: 999,
                  backgroundColor: "rgba(255,255,255,0.16)",
                }}
              >
                <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>
                  {t("vault.viewerRetry")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : item.media_type === "video" && videoSource ? (
          <PulledVideo
            key={`${item.id}-${attempt}`}
            source={videoSource}
            onLoadingChange={setLoading}
            onError={() => {
              setLoading(false);
              setLoadError(true);
            }}
          />
        ) : (
          <Image
            key={`${item.id}-${attempt}`}
            testID="vault-pulled-image"
            source={{ uri, headers }}
            cachePolicy="none"
            contentFit="contain"
            onLoadStart={() => {
              setLoading(true);
              setLoadError(false);
            }}
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setLoadError(true);
            }}
            style={{ width: "100%", flex: 1 }}
          />
        )}

        {loading && !loadError && uri ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { alignItems: "center", justifyContent: "center" },
            ]}
          >
            <ActivityIndicator color="#ffffff" />
          </View>
        ) : null}
      </View>

      {hasPrev || hasNext ? (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            paddingHorizontal: 20,
            paddingVertical: 12,
          }}
        >
          <Pressable
            testID="vault-viewer-prev"
            disabled={!hasPrev}
            onPress={() => {
              onActivity?.();
              onPrev?.();
            }}
            style={{
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: "rgba(255,255,255,0.14)",
              opacity: hasPrev ? 1 : 0.35,
            }}
          >
            <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>
              {t("vault.viewerPrev")}
            </Text>
          </Pressable>
          <Pressable
            testID="vault-viewer-next"
            disabled={!hasNext}
            onPress={() => {
              onActivity?.();
              onNext?.();
            }}
            style={{
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: "rgba(255,255,255,0.14)",
              opacity: hasNext ? 1 : 0.35,
            }}
          >
            <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>
              {t("vault.viewerNext")}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function PulledVideo({
  source,
  onLoadingChange,
  onError,
}: {
  source: { uri: string; headers: Record<string, string> };
  onLoadingChange: (loading: boolean) => void;
  onError: () => void;
}) {
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.play();
  });

  useEffect(() => {
    const sub = player.addListener?.("statusChange", (payload: { status?: string }) => {
      if (payload?.status === "loading") {
        onLoadingChange(true);
      } else if (payload?.status === "readyToPlay" || payload?.status === "idle") {
        onLoadingChange(false);
      } else if (payload?.status === "error") {
        onError();
      }
    });
    return () => {
      sub?.remove?.();
      try {
        player.pause();
      } catch {
        // Native player may already be released on unmount.
      }
    };
  }, [onError, onLoadingChange, player]);

  return (
    <VideoView
      testID="vault-pulled-video"
      player={player}
      style={{ width: "100%", flex: 1 }}
      contentFit="contain"
      nativeControls
      fullscreenOptions={{ enable: true }}
      allowsPictureInPicture={false}
    />
  );
}
