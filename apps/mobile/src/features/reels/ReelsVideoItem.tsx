import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useTranslation } from "react-i18next";
import { Icon } from "@/components/Icon";
import type { PigPhoto } from "@librephotos/api-client";
import type { ReelsPlaybackRate } from "./reelsPlayback";

export const ReelsVideoItem = memo(function ReelsVideoItem({
  photo,
  videoUri,
  posterUri,
  headers,
  width,
  height,
  active,
  playbackRate,
  initialPosition,
  isFavorite,
  onSavePosition,
  onToggleFavorite,
  onCycleRate,
  onOpenInfo,
  onTrash,
}: {
  photo: PigPhoto;
  videoUri: string;
  posterUri: string;
  headers: Record<string, string>;
  width: number;
  height: number;
  active: boolean;
  playbackRate: ReelsPlaybackRate;
  initialPosition: number;
  isFavorite: boolean;
  onSavePosition: (hash: string, seconds: number) => void;
  onToggleFavorite: () => void;
  onCycleRate: () => void;
  onOpenInfo: () => void;
  onTrash: () => void;
}) {
  const hash = photo.image_hash || photo.id;

  return (
    <View style={{ width, height, backgroundColor: "#000" }}>
      {active ? (
        <ActiveReelsPlayer
          hash={hash}
          videoUri={videoUri}
          posterUri={posterUri}
          headers={headers}
          width={width}
          height={height}
          playbackRate={playbackRate}
          initialPosition={initialPosition}
          onSavePosition={onSavePosition}
        />
      ) : (
        <Image
          testID={`reels-poster-${hash}`}
          source={{ uri: posterUri, headers }}
          style={{ width, height }}
          contentFit="contain"
          cachePolicy="disk"
          transition={120}
        />
      )}

      {/* Bottom-left metadata overlay */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 16,
          right: 84,
          bottom: 28,
          gap: 4,
        }}
      >
        {photo.date ? (
          <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600", textShadowColor: "#000", textShadowRadius: 4 }}>
            {photo.date.slice(0, 10)}
          </Text>
        ) : null}
        {photo.location ? (
          <Text
            numberOfLines={1}
            style={{ color: "rgba(255,255,255,0.85)", fontSize: 12, textShadowColor: "#000", textShadowRadius: 4 }}
          >
            {photo.location}
          </Text>
        ) : null}
      </View>

      {/* Right-side action rail */}
      <ReelsActionRail
        hash={hash}
        isFavorite={isFavorite}
        playbackRate={playbackRate}
        onToggleFavorite={onToggleFavorite}
        onCycleRate={onCycleRate}
        onOpenInfo={onOpenInfo}
        onTrash={onTrash}
      />
    </View>
  );
});

function ActiveReelsPlayer({
  hash,
  videoUri,
  posterUri,
  headers,
  width,
  height,
  playbackRate,
  initialPosition,
  onSavePosition,
}: {
  hash: string;
  videoUri: string;
  posterUri: string;
  headers: Record<string, string>;
  width: number;
  height: number;
  playbackRate: ReelsPlaybackRate;
  initialPosition: number;
  onSavePosition: (hash: string, seconds: number) => void;
}) {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const saveRef = useRef(onSavePosition);
  saveRef.current = onSavePosition;

  const source = useMemo(() => ({ uri: videoUri, headers }), [videoUri, headers]);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = true;
    instance.playbackRate = playbackRate;
    if (initialPosition > 0.5) {
      instance.currentTime = initialPosition;
    }
    instance.play();
  });

  useEffect(() => {
    const sub = player.addListener("statusChange", ({ status }) => {
      if (status === "readyToPlay") setReady(true);
    });
    return () => sub.remove();
  }, [player]);

  useEffect(() => {
    player.playbackRate = playbackRate;
  }, [player, playbackRate]);

  useEffect(() => {
    return () => {
      try {
        saveRef.current(hash, player.currentTime ?? 0);
        player.pause();
      } catch {
        // Ignore teardown errors on unmounted native player
      }
    };
  }, [hash, player]);

  const togglePlay = () => {
    if (paused) {
      player.play();
      setPaused(false);
    } else {
      saveRef.current(hash, player.currentTime ?? 0);
      player.pause();
      setPaused(true);
    }
  };

  return (
    <Pressable
      testID={`reels-player-tap-${hash}`}
      accessibilityRole="button"
      accessibilityLabel={paused ? t("reels.play") : t("reels.pause")}
      onPress={togglePlay}
      style={{ width, height, justifyContent: "center", alignItems: "center" }}
    >
      {!ready ? (
        <Image
          source={{ uri: posterUri, headers }}
          style={{ position: "absolute", width, height }}
          contentFit="contain"
          cachePolicy="disk"
        />
      ) : null}
      <VideoView
        testID={`reels-video-${hash}`}
        player={player}
        surfaceType="textureView"
        style={{ width, height }}
        contentFit="contain"
        nativeControls={false}
        allowsPictureInPicture={false}
      />
      {paused ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: "rgba(0,0,0,0.55)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="play" size={30} color="#ffffff" />
        </View>
      ) : null}
    </Pressable>
  );
}

function ReelsActionRail({
  hash,
  isFavorite,
  playbackRate,
  onToggleFavorite,
  onCycleRate,
  onOpenInfo,
  onTrash,
}: {
  hash: string;
  isFavorite: boolean;
  playbackRate: ReelsPlaybackRate;
  onToggleFavorite: () => void;
  onCycleRate: () => void;
  onOpenInfo: () => void;
  onTrash: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View
      style={{
        position: "absolute",
        right: 12,
        bottom: 32,
        gap: 18,
        alignItems: "center",
      }}
    >
      <RailButton
        testID={`reels-fav-${hash}`}
        icon={isFavorite ? "heartFilled" : "heart"}
        color={isFavorite ? "#ef4444" : "#ffffff"}
        label={isFavorite ? t("selection.unfavorite") : t("selection.favorite")}
        onPress={onToggleFavorite}
      />
      <Pressable
        testID={`reels-speed-${hash}`}
        accessibilityRole="button"
        accessibilityLabel={t("reels.speed")}
        onPress={onCycleRate}
        style={{ alignItems: "center", gap: 4 }}
      >
        <View
          style={{
            minWidth: 44,
            height: 36,
            borderRadius: 18,
            backgroundColor: "rgba(0,0,0,0.55)",
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.28)",
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 8,
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "700" }}>{playbackRate}x</Text>
        </View>
        <Text style={{ color: "#ffffff", fontSize: 11 }}>{t("reels.speed")}</Text>
      </Pressable>
      <RailButton
        testID={`reels-info-${hash}`}
        icon="info"
        color="#ffffff"
        label={t("reels.info")}
        onPress={onOpenInfo}
      />
      <RailButton
        testID={`reels-trash-${hash}`}
        icon="trash"
        color="#ffffff"
        label={t("selection.trash")}
        onPress={onTrash}
      />
    </View>
  );
}

function RailButton({
  testID,
  icon,
  color,
  label,
  onPress,
}: {
  testID: string;
  icon: "heart" | "heartFilled" | "info" | "trash";
  color: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ alignItems: "center", gap: 4 }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: "rgba(0,0,0,0.5)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={icon} size={22} color={color} />
      </View>
      <Text style={{ color: "#ffffff", fontSize: 11 }}>{label}</Text>
    </Pressable>
  );
}
