import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { bigThumbnailUrl, mediaHeaders, useUserSelfDetailsQuery } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { useAccessToken } from "@/hooks/use-access-token";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { serverAddress } from "@/lib/apiClient";
import { useMutations } from "@/mutations/useMutations";
import { useAuthStore } from "@/stores/auth";
import { useToastStore } from "@/stores/toasts";
import { useTheme } from "@/theme";
import { useRoamQueue, type RoamFetcher } from "./useRoamQueue";

export function RoamScreen({ customFetcher }: { customFetcher?: RoamFetcher } = {}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isOnline = useOnlineStatus();
  const token = useAccessToken();
  const base = serverAddress();
  const mutations = useMutations();
  const pushToast = useToastStore((s) => s.push);
  const userId = useAuthStore((s) => s.userId);
  const user = useUserSelfDetailsQuery(userId ?? undefined);
  const favoriteThreshold = user.data?.favorite_min_rating ?? 4;

  const { width, height } = useWindowDimensions();
  const [showInfo, setShowInfo] = useState(true);

  const roam = useRoamQueue(isOnline, customFetcher);
  const headers = useMemo(() => mediaHeaders(token), [token]);
  const current = roam.current;
  const hash = current ? current.image_hash || current.id : "";
  const isFavorite = current ? (current.rating ?? 0) >= favoriteThreshold : false;

  const handleToggleFavorite = useCallback(async () => {
    if (!current) return;
    const nextFav = !isFavorite;
    roam.updateRating(hash, nextFav ? favoriteThreshold : 0);
    try {
      await mutations.favorite([hash], nextFav);
    } catch {
      roam.updateRating(hash, current.rating ?? 0);
      pushToast({ level: "error", message: t("common.error") });
    }
  }, [current, favoriteThreshold, hash, isFavorite, mutations, pushToast, roam, t]);

  return (
    <View testID="roam-screen" style={{ flex: 1, backgroundColor: "#000" }}>
      <View
        style={{
          position: "absolute",
          top: insets.top + 10,
          left: 16,
          right: 16,
          zIndex: 10,
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ color: "#fff", fontSize: 18, fontWeight: "700" }}>{t("roam.title")}</Text>
        <Pressable
          testID="roam-refresh"
          accessibilityRole="button"
          accessibilityLabel={t("roam.shuffle")}
          onPress={roam.refresh}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 16,
            backgroundColor: "rgba(0,0,0,0.55)",
          }}
        >
          <Icon name="refresh" size={16} color="#fff" />
          <Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>{t("roam.shuffle")}</Text>
        </Pressable>
      </View>

      {!isOnline && !current ? (
        <RoamCenterState testID="roam-offline" title={t("common.offline")} subtitle={t("offline.needsConnection")} />
      ) : roam.isLoading && !current ? (
        <View testID="roam-loading" style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator size="large" color="#fff" />
        </View>
      ) : roam.error && !current ? (
        <RoamCenterState
          testID="roam-error"
          title={t("common.loadFailed")}
          actionLabel={t("common.retry")}
          onAction={roam.refresh}
        />
      ) : !current ? (
        <RoamCenterState
          testID="roam-empty"
          title={t("roam.emptyTitle")}
          subtitle={t("roam.emptySubtitle")}
          actionLabel={t("common.retry")}
          onAction={roam.refresh}
        />
      ) : (
        <>
          <Pressable
            testID="roam-image-tap"
            onPress={() => setShowInfo((v) => !v)}
            style={{ flex: 1, justifyContent: "center", alignItems: "center" }}
          >
            <Image
              testID={`roam-image-${hash}`}
              source={{ uri: bigThumbnailUrl(base, hash), headers }}
              style={{ width, height }}
              contentFit="contain"
              cachePolicy="disk"
              transition={150}
            />
          </Pressable>

          {showInfo ? (
            <View
              testID="roam-meta"
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 16,
                right: 16,
                bottom: insets.bottom + 84,
                backgroundColor: "rgba(0,0,0,0.58)",
                borderRadius: 12,
                padding: 12,
                gap: 4,
              }}
            >
              <Text style={{ color: "#fff", fontSize: 15, fontWeight: "600" }}>
                {current.date ? current.date.slice(0, 10) : t("viewer.withoutTimestamp")}
              </Text>
              <Text style={{ color: "rgba(255,255,255,0.8)", fontSize: 13 }} numberOfLines={1}>
                {current.location || t("viewer.noLocation")}
              </Text>
            </View>
          ) : null}

          <View
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              bottom: insets.bottom + 20,
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
            }}
          >
            <Pressable
              testID="roam-prev"
              disabled={roam.index === 0}
              onPress={roam.prev}
              style={{
                opacity: roam.index === 0 ? 0.4 : 1,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 20,
                backgroundColor: "rgba(255,255,255,0.16)",
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "600" }}>{t("roam.prev")}</Text>
            </Pressable>

            <Pressable
              testID="roam-favorite"
              onPress={() => void handleToggleFavorite()}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 20,
                backgroundColor: "rgba(255,255,255,0.16)",
              }}
            >
              <Icon name={isFavorite ? "heartFilled" : "heart"} size={18} color={isFavorite ? "#ef4444" : "#fff"} />
              <Text style={{ color: "#fff", fontWeight: "600" }}>
                {isFavorite ? t("selection.unfavorite") : t("selection.favorite")}
              </Text>
            </Pressable>

            <Pressable
              testID="roam-next"
              onPress={roam.next}
              style={{
                paddingHorizontal: 18,
                paddingVertical: 10,
                borderRadius: 20,
                backgroundColor: theme.brand,
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "700" }}>{t("roam.next")}</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

function RoamCenterState({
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
