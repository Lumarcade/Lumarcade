import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  endpoints,
  mediaHeaders,
  useApiClient,
  type MovieItem,
} from "@librephotos/api-client";
import { EmptyState } from "@/components/EmptyState";
import { Icon } from "@/components/Icon";
import { useAccessToken } from "@/hooks/use-access-token";
import { serverAddress } from "@/lib/apiClient";
import { useTheme } from "@/theme";
import {
  findActiveCue,
  formatMovieDuration,
  movieStreamUrl,
  movieSubtitleUrl,
  parseWebVtt,
  type VttCue,
} from "./movieUrls";

const MOVIE_PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;
type MoviePlaybackRate = (typeof MOVIE_PLAYBACK_RATES)[number];

const PROGRESS_INTERVAL_MS = 10_000;

function nextRate(current: MoviePlaybackRate): MoviePlaybackRate {
  const idx = MOVIE_PLAYBACK_RATES.indexOf(current);
  return MOVIE_PLAYBACK_RATES[(idx + 1) % MOVIE_PLAYBACK_RATES.length] ?? 1;
}

export function MoviePlayerScreen({ movieId }: { movieId: number }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const client = useApiClient();
  const accessToken = useAccessToken();

  const detailQuery = useQuery({
    queryKey: ["movie-detail", movieId],
    queryFn: () => endpoints.fetchMovieDetail(client, movieId),
    enabled: Number.isFinite(movieId) && movieId > 0,
  });

  if (!Number.isFinite(movieId) || movieId <= 0) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000000", justifyContent: "center" }}>
        <EmptyState
          icon="film"
          title={t("movies.loadFailed")}
          body={t("movies.loadFailedHint")}
          actionLabel={t("common.back")}
          onAction={() => router.back()}
        />
      </View>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <View
        testID="movie-player-loading"
        style={{ flex: 1, backgroundColor: "#000000", alignItems: "center", justifyContent: "center" }}
      >
        <ActivityIndicator size="large" color={theme.brand} />
      </View>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000000", justifyContent: "center" }}>
        <EmptyState
          testID="movie-player-error"
          icon="film"
          title={t("movies.loadFailed")}
          body={t("movies.loadFailedHint")}
          actionLabel={t("movies.retry")}
          onAction={() => void detailQuery.refetch()}
        />
      </View>
    );
  }

  const serverUrl = serverAddress();
  const headers = mediaHeaders(accessToken);

  return (
    <View style={{ flex: 1, backgroundColor: "#000000", paddingTop: insets.top }}>
      <MoviePlayerBody
        movie={detailQuery.data}
        streamUri={movieStreamUrl(serverUrl, detailQuery.data.id)}
        serverUrl={serverUrl}
        headers={headers}
        onClose={() => router.back()}
        bottomInset={insets.bottom}
      />
    </View>
  );
}

function MoviePlayerBody({
  movie,
  streamUri,
  serverUrl,
  headers,
  onClose,
  bottomInset,
}: {
  movie: MovieItem;
  streamUri: string;
  serverUrl: string;
  headers: Record<string, string>;
  onClose: () => void;
  bottomInset: number;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const client = useApiClient();
  const queryClient = useQueryClient();

  const [playbackRate, setPlaybackRate] = useState<MoviePlaybackRate>(1);
  const [muted, setMuted] = useState(false);
  const [subtitleSheetOpen, setSubtitleSheetOpen] = useState(false);
  const [activeSubIndex, setActiveSubIndex] = useState<number | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<VttCue[]>([]);
  const [subtitleNotice, setSubtitleNotice] = useState<string | null>(null);
  const [activeCaption, setActiveCaption] = useState<string | null>(null);

  const restoredRef = useRef(false);
  const headersRef = useRef(headers);
  useEffect(() => {
    headersRef.current = headers;
  }, [headers]);

  const source = useMemo(() => ({ uri: streamUri, headers }), [streamUri, headers]);

  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.muted = muted;
    instance.playbackRate = playbackRate;
    const resumeAt = movie.position_sec;
    if (resumeAt > 1 && (movie.duration_sec <= 0 || resumeAt < movie.duration_sec - 5)) {
      instance.currentTime = resumeAt;
      restoredRef.current = true;
    }
    instance.play();
  });

  const reportProgress = useCallback(
    (positionSec: number, durationSec?: number) => {
      if (!Number.isFinite(positionSec) || positionSec <= 0.5) return;
      const dur = durationSec && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : movie.duration_sec;
      void endpoints.updateMovieProgress(client, movie.id, {
        position_sec: positionSec,
        duration_sec: dur > 0 ? dur : undefined,
      })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["movies"] });
        })
        .catch(() => {
          // Ignore transient network errors during background progress reporting.
        });
    },
    [client, movie.duration_sec, movie.id, queryClient],
  );

  // Seek on readyToPlay if initial seek didn't take effect before metadata loaded.
  useEffect(() => {
    const sub = player.addListener("statusChange", ({ status }) => {
      if (status === "readyToPlay" && !restoredRef.current) {
        const resumeAt = movie.position_sec;
        if (resumeAt > 1 && (movie.duration_sec <= 0 || resumeAt < movie.duration_sec - 5)) {
          try {
            player.currentTime = resumeAt;
          } catch {
            // Safe guard for mocked/older players
          }
        }
        restoredRef.current = true;
      }
    });
    return () => sub.remove();
  }, [movie.duration_sec, movie.position_sec, player]);

  useEffect(() => {
    player.playbackRate = playbackRate;
  }, [player, playbackRate]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  // Periodic progress reporting + final report on unmount.
  useEffect(() => {
    const timer = setInterval(() => {
      try {
        if (player.currentTime > 0.5) {
          reportProgress(player.currentTime, player.duration);
        }
      } catch {
        // Ignore player teardown errors
      }
    }, PROGRESS_INTERVAL_MS);

    return () => {
      clearInterval(timer);
      try {
        reportProgress(player.currentTime ?? 0, player.duration);
        player.pause();
      } catch {
        // Ignore player teardown errors
      }
    };
  }, [player, reportProgress]);

  // Client-side subtitle cue sync when a WebVTT subtitle track is loaded.
  useEffect(() => {
    if (subtitleCues.length === 0) return;
    const update = () => {
      try {
        setActiveCaption(findActiveCue(subtitleCues, player.currentTime ?? 0));
      } catch {
        setActiveCaption(null);
      }
    };
    const immediate = setTimeout(update, 0);
    const timer = setInterval(update, 500);
    return () => {
      clearTimeout(immediate);
      clearInterval(timer);
    };
  }, [player, subtitleCues]);

  const handleSelectSubtitle = async (subIndex: number | null) => {
    setActiveSubIndex(subIndex);
    setSubtitleNotice(null);
    setActiveCaption(null);
    if (subIndex === null) {
      setSubtitleCues([]);
      setSubtitleSheetOpen(false);
      return;
    }
    try {
      const url = movieSubtitleUrl(serverUrl, movie.id, subIndex);
      const res = await fetch(url, { headers: headersRef.current });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const vtt = await res.text();
      const parsed = parseWebVtt(vtt);
      if (parsed.length === 0) {
        setSubtitleCues([]);
        setSubtitleNotice(t("movies.subtitlesUnsupportedFallback"));
      } else {
        setSubtitleCues(parsed);
        setSubtitleSheetOpen(false);
      }
    } catch {
      setSubtitleCues([]);
      setSubtitleNotice(t("movies.subtitlesUnsupportedFallback"));
    }
  };

  const handleClose = () => {
    try {
      reportProgress(player.currentTime ?? 0, player.duration);
      player.pause();
    } catch {
      // Ignore player teardown errors
    }
    onClose();
  };

  const durationLabel = formatMovieDuration(movie.duration_sec);

  return (
    <View testID="movie-player-screen" style={{ flex: 1, backgroundColor: "#000000" }}>
      {/* Top control bar */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 14,
          paddingVertical: 10,
          backgroundColor: "rgba(0,0,0,0.85)",
        }}
      >
        <Pressable
          testID="movie-player-close"
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
          hitSlop={10}
          onPress={handleClose}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: "rgba(255,255,255,0.14)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="back" size={20} color="#ffffff" />
        </Pressable>

        <Text numberOfLines={1} style={{ flex: 1, color: "#ffffff", fontSize: 15, fontWeight: "600" }}>
          {movie.title}
        </Text>

        <Pressable
          testID="movie-player-speed"
          accessibilityRole="button"
          accessibilityLabel={t("movies.playbackSpeed")}
          onPress={() => setPlaybackRate((prev) => nextRate(prev))}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: "rgba(255,255,255,0.14)",
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "700" }}>{playbackRate}x</Text>
        </Pressable>

        <Pressable
          testID="movie-player-mute"
          accessibilityRole="button"
          accessibilityLabel={muted ? t("viewer.unmute") : t("viewer.mute")}
          onPress={() => setMuted((prev) => !prev)}
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: "rgba(255,255,255,0.14)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={muted ? "volumeOff" : "volumeOn"} size={18} color="#ffffff" />
        </Pressable>

        <Pressable
          testID="movie-player-subtitles"
          accessibilityRole="button"
          accessibilityLabel={t("movies.subtitles")}
          onPress={() => setSubtitleSheetOpen(true)}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: activeSubIndex !== null ? theme.brand : "rgba(255,255,255,0.14)",
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "700" }}>CC</Text>
        </Pressable>
      </View>

      {/* Video Stage */}
      <View style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000000", justifyContent: "center" }}>
        <VideoView
          testID="movie-player-video"
          player={player}
          style={{ width: "100%", height: "100%" }}
          contentFit="contain"
          nativeControls
          fullscreenOptions={{ enable: true }}
          allowsPictureInPicture={false}
        />
        {activeCaption ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              bottom: 42,
              alignItems: "center",
            }}
          >
            <View
              testID="movie-player-caption"
              style={{
                backgroundColor: "rgba(0,0,0,0.74)",
                paddingHorizontal: 12,
                paddingVertical: 5,
                borderRadius: 8,
              }}
            >
              <Text style={{ color: "#ffffff", fontSize: 14, textAlign: "center", lineHeight: 20 }}>
                {activeCaption}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      {/* Movie Metadata */}
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={{ padding: 16, paddingBottom: bottomInset + 24, gap: 12 }}
      >
        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700" }}>{movie.title}</Text>
          <Text style={{ color: theme.muted, fontSize: 13 }}>
            {[
              movie.release_year ? String(movie.release_year) : "",
              movie.rating != null && movie.rating > 0 ? `★ ${movie.rating.toFixed(1)}` : "",
              durationLabel,
              movie.rel_dir || "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>

        {movie.genres.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {movie.genres.map((genre) => (
              <View
                key={genre}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: theme.card,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <Text style={{ color: theme.text, fontSize: 12 }}>{genre}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {movie.overview ? (
          <Text style={{ color: theme.text, fontSize: 14, lineHeight: 21 }}>{movie.overview}</Text>
        ) : null}

        {movie.subtitles.length > 0 ? (
          <View
            style={{
              padding: 12,
              borderRadius: 12,
              backgroundColor: theme.card,
              borderWidth: 1,
              borderColor: theme.border,
              gap: 6,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
              {t("movies.availableSubtitles", { count: movie.subtitles.length })}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 12 }}>
              {movie.subtitles.map((s) => `${s.label}${s.ext ? ` (${s.ext})` : ""}`).join(" · ")}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Subtitle Picker Modal */}
      <Modal
        visible={subtitleSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSubtitleSheetOpen(false)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" }}
          onPress={() => setSubtitleSheetOpen(false)}
        >
          <Pressable
            onPress={() => {}}
            style={{
              backgroundColor: theme.card,
              borderTopLeftRadius: 18,
              borderTopRightRadius: 18,
              padding: 18,
              paddingBottom: bottomInset + 18,
              gap: 10,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{t("movies.subtitles")}</Text>
            {subtitleNotice ? (
              <Text testID="movie-subtitle-notice" style={{ color: theme.muted, fontSize: 12 }}>
                {subtitleNotice}
              </Text>
            ) : null}

            <Pressable
              testID="movie-subtitle-off"
              onPress={() => void handleSelectSubtitle(null)}
              style={{
                paddingVertical: 12,
                paddingHorizontal: 14,
                borderRadius: 10,
                backgroundColor: activeSubIndex === null ? theme.brand : theme.background,
              }}
            >
              <Text style={{ color: activeSubIndex === null ? "#ffffff" : theme.text, fontSize: 14, fontWeight: "600" }}>
                {t("movies.subtitlesOff")}
              </Text>
            </Pressable>

            {movie.subtitles.length === 0 ? (
              <Text style={{ color: theme.muted, fontSize: 13, paddingVertical: 8 }}>{t("movies.noSubtitles")}</Text>
            ) : (
              movie.subtitles.map((sub) => {
                const selected = activeSubIndex === sub.index;
                return (
                  <Pressable
                    key={sub.index}
                    testID={`movie-subtitle-${sub.index}`}
                    onPress={() => void handleSelectSubtitle(sub.index)}
                    style={{
                      paddingVertical: 12,
                      paddingHorizontal: 14,
                      borderRadius: 10,
                      backgroundColor: selected ? theme.brand : theme.background,
                    }}
                  >
                    <Text style={{ color: selected ? "#ffffff" : theme.text, fontSize: 14, fontWeight: "600" }}>
                      {sub.label}
                      {sub.ext ? ` (${sub.ext})` : ""}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
