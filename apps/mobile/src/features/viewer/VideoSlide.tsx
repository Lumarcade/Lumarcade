import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useTranslation } from "react-i18next";
import { Icon } from "@/components/Icon";
import { preferencesStorage } from "@/lib/preferencesStorage";

export const VIEWER_VIDEO_RATES = [0.5, 1, 1.5, 2] as const;
export type ViewerVideoRate = (typeof VIEWER_VIDEO_RATES)[number];
export const VIEWER_VIDEO_RATE_STORAGE_KEY = "lumarcade.viewer.videoPlaybackRate";

export function isViewerVideoRate(value: unknown): value is ViewerVideoRate {
  return typeof value === "number" && (VIEWER_VIDEO_RATES as readonly number[]).includes(value);
}

export function loadViewerVideoRate(): ViewerVideoRate {
  const raw = preferencesStorage.getSync(VIEWER_VIDEO_RATE_STORAGE_KEY);
  if (!raw) return 1;
  const parsed = Number(raw);
  return isViewerVideoRate(parsed) ? parsed : 1;
}

export function saveViewerVideoRate(rate: ViewerVideoRate): void {
  void preferencesStorage.set(VIEWER_VIDEO_RATE_STORAGE_KEY, String(rate));
}

export function nextViewerVideoRate(current: ViewerVideoRate): ViewerVideoRate {
  const idx = VIEWER_VIDEO_RATES.indexOf(current);
  if (idx === -1) return 1;
  return VIEWER_VIDEO_RATES[(idx + 1) % VIEWER_VIDEO_RATES.length] ?? 1;
}

/**
 * A video slide, played with `expo-video`.
 *
 * `expo-video` is bundled in Expo Go, so this needs no dev build — the
 * constraint that rules out most native modules in this app (README "Dependency
 * constraints"). Its `VideoSource` accepts request headers, which React Native
 * needs because there is no shared cookie jar for `/media/` the way the web
 * frontend relies on.
 *
 * **Only the active slide mounts a player.** A pager window is up to 500 slides
 * and each `useVideoPlayer` is a real native player holding a decoder; mounting
 * them all would exhaust the device. Inactive video slides render their poster
 * with a play badge, which is also what the user actually wants to see while
 * swiping past.
 */
export function VideoSlide({
  uri,
  posterUri,
  headers,
  cachePolicy = "disk",
  width,
  height,
  active,
  onTap,
  testID,
}: {
  uri: string;
  posterUri: string | null;
  headers: Record<string, string>;
  cachePolicy?: "disk" | "none";
  width: number;
  height: number;
  active: boolean;
  onTap?: () => void;
  testID?: string;
}) {
  if (!active) {
    return (
      <VideoPoster
        testID={testID}
        posterUri={posterUri}
        headers={headers}
        cachePolicy={cachePolicy}
        width={width}
        height={height}
        onTap={onTap}
      />
    );
  }
  return (
    <ActiveVideo
      testID={testID}
      uri={uri}
      headers={headers}
      width={width}
      height={height}
      onTap={onTap}
    />
  );
}

function VideoPoster({
  posterUri,
  headers,
  cachePolicy = "disk",
  width,
  height,
  onTap,
  testID,
}: {
  posterUri: string | null;
  headers: Record<string, string>;
  cachePolicy?: "disk" | "none";
  width: number;
  height: number;
  onTap?: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onTap}
      accessibilityRole="button"
      accessibilityLabel={t("viewer.playVideo")}
      style={{ width, height, alignItems: "center", justifyContent: "center" }}
    >
      <Image
        testID={testID}
        source={posterUri ? { uri: posterUri, headers } : undefined}
        style={{ width, height }}
        contentFit="contain"
        cachePolicy={cachePolicy}
        transition={150}
      />
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: "rgba(0,0,0,0.5)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="play" size={28} color="#ffffff" />
      </View>
      <Text
        style={{
          position: "absolute",
          bottom: height * 0.16,
          color: "rgba(255,255,255,0.85)",
          fontSize: 12,
        }}
      >
        {t("viewer.video")}
      </Text>
    </Pressable>
  );
}

function ActiveVideo({
  uri,
  headers,
  width,
  height,
  onTap,
  testID,
}: {
  uri: string;
  headers: Record<string, string>;
  width: number;
  height: number;
  onTap?: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [playbackRate, setPlaybackRate] = useState<ViewerVideoRate>(() => loadViewerVideoRate());
  const [muted, setMuted] = useState(false);
  const source = useMemo(() => ({ uri, headers }), [uri, headers]);

  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.playbackRate = playbackRate;
    instance.muted = muted;
    // Autoplay: a tap that opened a video is a request to watch it. Muted
    // start is a browser convention, not a phone one — the user chose this.
    instance.play();
  });

  useEffect(() => {
    player.playbackRate = playbackRate;
  }, [player, playbackRate]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  const handleCycleRate = () => {
    setPlaybackRate((prev) => {
      const next = nextViewerVideoRate(prev);
      saveViewerVideoRate(next);
      return next;
    });
  };

  return (
    <Pressable
      onPress={onTap}
      style={{ width, height, alignItems: "center", justifyContent: "center" }}
    >
      <VideoView
        testID={testID}
        player={player}
        style={{ width, height }}
        contentFit="contain"
        nativeControls
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture={false}
      />
      <View
        style={{
          position: "absolute",
          top: 96,
          right: 14,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Pressable
          testID="video-slide-speed"
          accessibilityRole="button"
          accessibilityLabel={t("viewer.playbackSpeed")}
          onPress={handleCycleRate}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: "rgba(0,0,0,0.58)",
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.22)",
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "700" }}>{playbackRate}x</Text>
        </Pressable>
        <Pressable
          testID="video-slide-mute"
          accessibilityRole="button"
          accessibilityLabel={muted ? t("viewer.unmute") : t("viewer.mute")}
          onPress={() => setMuted((prev) => !prev)}
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: "rgba(0,0,0,0.58)",
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.22)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={muted ? "volumeOff" : "volumeOn"} size={17} color="#ffffff" />
        </Pressable>
      </View>
    </Pressable>
  );
}
