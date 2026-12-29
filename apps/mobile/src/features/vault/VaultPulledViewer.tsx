import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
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
};

/**
 * Ephemeral single-item viewer for on-demand pulled vault media.
 * Uses port 8001 signed URLs with `X-Vault-Token` and disables all caching.
 */
export function VaultPulledViewer({ item, grant, serverUrl, onClose, onLock }: Props) {
  const { t } = useTranslation();
  const uri = vaultMediaUrl(serverUrl, item.file_url);
  const headers = vaultMediaHeaders(grant);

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
        {!uri ? (
          <Text testID="vault-viewer-error" style={{ color: "#f87171", fontSize: 14, paddingHorizontal: 24, textAlign: "center" }}>
            {t("vault.viewerError")}
          </Text>
        ) : item.media_type === "video" ? (
          <PulledVideo uri={uri} headers={headers} />
        ) : (
          <Image
            testID="vault-pulled-image"
            source={{ uri, headers }}
            cachePolicy="none"
            contentFit="contain"
            style={{ width: "100%", flex: 1 }}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

function PulledVideo({ uri, headers }: { uri: string; headers: Record<string, string> }) {
  const player = useVideoPlayer({ uri, headers }, (instance) => {
    instance.loop = false;
    instance.play();
  });

  useEffect(() => {
    return () => {
      try {
        player.pause();
      } catch {
        // Native player may already be released on unmount.
      }
    };
  }, [player]);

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
