import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  endpoints,
  mediaHeaders,
  useApiClient,
  type MovieItem,
} from "@librephotos/api-client";
import { EmptyState } from "@/components/EmptyState";
import { Icon } from "@/components/Icon";
import { SearchField } from "@/components/SearchField";
import { SegmentedControl } from "@/components/SegmentedControl";
import { useAccessToken } from "@/hooks/use-access-token";
import { serverAddress } from "@/lib/apiClient";
import { useTheme, type ThemeColors } from "@/theme";
import { formatMovieDuration, formatTimestamp, moviePosterUrl, movieProgressRatio } from "./movieUrls";

type ViewMode = "all" | "folders";

/**
 * Standalone Movie Library screen.
 *
 * Strictly isolated from the local SQLite photo mirror and the 8001 private space:
 * reads directly from `/api/windows/movies/*` over the authenticated main `apiClient`.
 */
export function MoviesScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const client = useApiClient();
  const queryClient = useQueryClient();
  const accessToken = useAccessToken();
  const { width: screenWidth } = useWindowDimensions();

  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("all");
  const [selectedFolder, setSelectedFolder] = useState<string>("");
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const serverUrl = serverAddress();
  const headers = useMemo(() => mediaHeaders(accessToken), [accessToken]);
  const trimmedQuery = searchQuery.trim();

  const configQuery = useQuery({
    queryKey: ["movies-config"],
    queryFn: () => endpoints.fetchMovieConfig(client),
  });

  const moviesQuery = useQuery({
    queryKey: ["movies", trimmedQuery, selectedFolder],
    queryFn: () =>
      endpoints.fetchMovies(client, {
        q: trimmedQuery || undefined,
        folder: selectedFolder || undefined,
      }),
    enabled: Boolean(configQuery.data?.root_path),
  });

  const scanMutation = useMutation({
    mutationFn: () => endpoints.scanMovieLibrary(client),
    onSuccess: async (res) => {
      if (res.error) {
        setScanNotice(res.error);
      } else {
        setScanNotice(t("movies.scanDone", { scanned: res.scanned, added: res.added }));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["movies"] }),
        queryClient.invalidateQueries({ queryKey: ["movies-config"] }),
      ]);
    },
    onError: () => {
      setScanNotice(t("movies.scanFailed"));
    },
  });

  const config = configQuery.data;
  const movieData = moviesQuery.data;
  const isUnconfigured = Boolean(config && !config.root_path.trim());
  const continueWatching = movieData?.continue_watching ?? [];
  const items = useMemo(() => movieData?.items ?? [], [movieData]);
  const folders = movieData?.folders ?? [];

  const showContinueWatching = continueWatching.length > 0 && !trimmedQuery && !selectedFolder;
  const columns = screenWidth >= 700 ? 4 : 2;
  const horizontalPad = 16;
  const gridGap = 12;
  const cardWidth = Math.max(120, Math.floor((screenWidth - horizontalPad * 2 - gridGap * (columns - 1)) / columns));
  const posterHeight = Math.round(cardWidth * 1.45);

  const groupedByFolder = useMemo(() => {
    const map = new Map<string, MovieItem[]>();
    for (const item of items) {
      const key = item.rel_dir || "";
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [items]);

  const openMovie = (movieId: number) => {
    router.push(`/movie/${movieId}` as Href);
  };

  return (
    <View testID="movies-screen" style={{ flex: 1, backgroundColor: theme.background }}>
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top + 8,
          paddingHorizontal: 16,
          paddingBottom: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: theme.border,
          backgroundColor: theme.background,
        }}
      >
        <Pressable
          testID="movies-back-btn"
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
          hitSlop={10}
          onPress={() => router.back()}
          style={{
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: theme.card,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="back" size={20} color={theme.text} />
        </Pressable>

        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 19, fontWeight: "700" }}>{t("movies.title")}</Text>
          {movieData ? (
            <Text style={{ color: theme.muted, fontSize: 12 }}>
              {t("movies.totalCount", { count: movieData.total })}
            </Text>
          ) : null}
        </View>

        <Pressable
          testID="movies-scan-btn"
          accessibilityRole="button"
          accessibilityLabel={t("movies.rescan")}
          disabled={scanMutation.isPending || isUnconfigured}
          onPress={() => {
            setScanNotice(null);
            scanMutation.mutate();
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.border,
            opacity: isUnconfigured ? 0.45 : 1,
          }}
        >
          {scanMutation.isPending ? (
            <ActivityIndicator size="small" color={theme.brand} />
          ) : (
            <Icon name="refresh" size={16} color={theme.brand} />
          )}
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
            {scanMutation.isPending ? t("movies.scanning") : t("movies.rescan")}
          </Text>
        </Pressable>
      </View>

      {scanNotice ? (
        <View
          testID="movies-scan-notice"
          style={{
            marginHorizontal: 16,
            marginTop: 10,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: theme.card,
            borderWidth: 1,
            borderColor: theme.border,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>{scanNotice}</Text>
          <Pressable hitSlop={8} onPress={() => setScanNotice(null)}>
            <Icon name="close" size={16} color={theme.muted} />
          </Pressable>
        </View>
      ) : null}

      {configQuery.isLoading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator size="large" color={theme.brand} />
        </View>
      ) : configQuery.isError ? (
        <EmptyState
          testID="movies-error"
          icon="film"
          title={t("movies.loadFailed")}
          body={t("movies.loadFailedHint")}
          actionLabel={t("movies.retry")}
          onAction={() => void configQuery.refetch()}
        />
      ) : isUnconfigured ? (
        <View testID="movies-unconfigured" style={{ flex: 1, justifyContent: "center" }}>
          <EmptyState
            icon="folders"
            title={t("movies.unconfiguredTitle")}
            body={t("movies.unconfiguredHint")}
            actionLabel={t("movies.retry")}
            onAction={() => void configQuery.refetch()}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 32, paddingTop: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <SearchField
              testID="movies-search"
              clearTestID="movies-search-clear"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t("movies.searchPlaceholder")}
              clearAccessibilityLabel={t("common.clear")}
            />

            <SegmentedControl<ViewMode>
              testID="movies-view-toggle"
              selected={viewMode}
              onSelect={(next) => {
                setViewMode(next);
                if (next === "all") setSelectedFolder("");
              }}
              segments={[
                { value: "all", label: t("movies.tabAll"), icon: "film" },
                { value: "folders", label: t("movies.tabFolders"), icon: "folders" },
              ]}
            />
          </View>

          {/* Continue watching row */}
          {showContinueWatching ? (
            <View testID="movies-continue-watching" style={{ marginTop: 18 }}>
              <Text
                style={{
                  color: theme.text,
                  fontSize: 16,
                  fontWeight: "700",
                  paddingHorizontal: 16,
                  marginBottom: 10,
                }}
              >
                {t("movies.continueWatching")}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
              >
                {continueWatching.map((movie) => (
                  <ContinueWatchingCard
                    key={movie.id}
                    movie={movie}
                    posterUri={movie.has_poster && serverUrl ? moviePosterUrl(serverUrl, movie.id) : null}
                    headers={headers}
                    theme={theme}
                    onPress={() => openMovie(movie.id)}
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* Folder filter chips in folders view */}
          {viewMode === "folders" && folders.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8, marginTop: 14 }}
            >
              <FolderChip
                testID="movies-folder-chip-all"
                label={t("movies.allFolders")}
                active={selectedFolder === ""}
                theme={theme}
                onPress={() => setSelectedFolder("")}
              />
              {folders.map((folder) => (
                <FolderChip
                  key={folder}
                  testID={`movies-folder-chip-${folder}`}
                  label={folder}
                  active={selectedFolder === folder}
                  theme={theme}
                  onPress={() => setSelectedFolder(folder)}
                />
              ))}
            </ScrollView>
          ) : null}

          {moviesQuery.isLoading ? (
            <View style={{ paddingVertical: 48, alignItems: "center" }}>
              <ActivityIndicator size="large" color={theme.brand} />
            </View>
          ) : moviesQuery.isError ? (
            <View style={{ paddingVertical: 32 }}>
              <EmptyState
                testID="movies-list-error"
                icon="film"
                title={t("movies.loadFailed")}
                body={t("movies.loadFailedHint")}
                actionLabel={t("movies.retry")}
                onAction={() => void moviesQuery.refetch()}
              />
            </View>
          ) : items.length === 0 ? (
            <View testID="movies-empty" style={{ paddingVertical: 32 }}>
              <EmptyState
                icon="film"
                title={trimmedQuery ? t("movies.noSearchResults") : t("movies.emptyTitle")}
                body={trimmedQuery ? t("movies.noSearchResultsHint") : t("movies.emptyHint")}
                actionLabel={trimmedQuery ? t("common.clear") : t("movies.rescan")}
                onAction={() => {
                  if (trimmedQuery) {
                    setSearchQuery("");
                  } else {
                    scanMutation.mutate();
                  }
                }}
              />
            </View>
          ) : viewMode === "folders" && !selectedFolder ? (
            <View style={{ marginTop: 16, gap: 20 }}>
              {groupedByFolder.map(([folder, folderItems]) => (
                <View key={folder || "__root__"} style={{ paddingHorizontal: 16 }}>
                  <Pressable
                    onPress={() => folder && setSelectedFolder(folder)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 }}
                  >
                    <Icon name="folders" size={18} color={theme.brand} />
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700", flex: 1 }}>
                      {folder || t("movies.rootFolder")}
                    </Text>
                    <Text style={{ color: theme.muted, fontSize: 12 }}>
                      {t("movies.totalCount", { count: folderItems.length })}
                    </Text>
                  </Pressable>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: gridGap }}>
                    {folderItems.map((movie) => (
                      <PosterCard
                        key={movie.id}
                        movie={movie}
                        width={cardWidth}
                        posterHeight={posterHeight}
                        posterUri={movie.has_poster && serverUrl ? moviePosterUrl(serverUrl, movie.id) : null}
                        headers={headers}
                        theme={theme}
                        onPress={() => openMovie(movie.id)}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: gridGap }}>
                {items.map((movie) => (
                  <PosterCard
                    key={movie.id}
                    movie={movie}
                    width={cardWidth}
                    posterHeight={posterHeight}
                    posterUri={movie.has_poster && serverUrl ? moviePosterUrl(serverUrl, movie.id) : null}
                    headers={headers}
                    theme={theme}
                    onPress={() => openMovie(movie.id)}
                  />
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

function ContinueWatchingCard({
  movie,
  posterUri,
  headers,
  theme,
  onPress,
}: {
  movie: MovieItem;
  posterUri: string | null;
  headers: Record<string, string>;
  theme: ThemeColors;
  onPress: () => void;
}) {
  const ratio = movieProgressRatio(movie.position_sec, movie.duration_sec);
  return (
    <Pressable
      testID={`movies-continue-${movie.id}`}
      onPress={onPress}
      style={{
        width: 196,
        borderRadius: 12,
        overflow: "hidden",
        backgroundColor: theme.card,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      <View style={{ width: 196, height: 112, backgroundColor: "#141418", alignItems: "center", justifyContent: "center" }}>
        {posterUri ? (
          <Image source={{ uri: posterUri, headers }} style={{ width: 196, height: 112 }} contentFit="cover" />
        ) : (
          <Icon name="film" size={28} color="#8e8e98" />
        )}
        <View
          style={{
            position: "absolute",
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: "rgba(0,0,0,0.58)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="play" size={18} color="#ffffff" />
        </View>
      </View>
      <View style={{ height: 3, backgroundColor: "rgba(255,255,255,0.12)" }}>
        <View
          testID={`movies-continue-bar-${movie.id}`}
          style={{ height: 3, width: `${Math.round(ratio * 100)}%`, backgroundColor: theme.brand }}
        />
      </View>
      <View style={{ padding: 10 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
          {movie.title}
        </Text>
        <Text style={{ color: theme.muted, fontSize: 11, marginTop: 2 }}>
          {formatTimestamp(movie.position_sec)}
          {movie.duration_sec > 0 ? ` / ${formatTimestamp(movie.duration_sec)}` : ""}
        </Text>
      </View>
    </Pressable>
  );
}

function PosterCard({
  movie,
  width,
  posterHeight,
  posterUri,
  headers,
  theme,
  onPress,
}: {
  movie: MovieItem;
  width: number;
  posterHeight: number;
  posterUri: string | null;
  headers: Record<string, string>;
  theme: ThemeColors;
  onPress: () => void;
}) {
  const ratio = movieProgressRatio(movie.position_sec, movie.duration_sec);
  const durationLabel = formatMovieDuration(movie.duration_sec);
  return (
    <Pressable
      testID={`movies-card-${movie.id}`}
      onPress={onPress}
      style={{
        width,
        borderRadius: 12,
        overflow: "hidden",
        backgroundColor: theme.card,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      <View
        style={{
          width,
          height: posterHeight,
          backgroundColor: "#141418",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {posterUri ? (
          <Image source={{ uri: posterUri, headers }} style={{ width, height: posterHeight }} contentFit="cover" />
        ) : (
          <Icon name="film" size={34} color="#8e8e98" />
        )}
        {movie.rating != null && movie.rating > 0 ? (
          <View
            style={{
              position: "absolute",
              top: 8,
              right: 8,
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 6,
              backgroundColor: "rgba(0,0,0,0.68)",
            }}
          >
            <Text style={{ color: "#fbbf24", fontSize: 11, fontWeight: "700" }}>{movie.rating.toFixed(1)}</Text>
          </View>
        ) : null}
      </View>
      {ratio > 0 ? (
        <View style={{ height: 3, backgroundColor: "rgba(255,255,255,0.12)" }}>
          <View style={{ height: 3, width: `${Math.round(ratio * 100)}%`, backgroundColor: theme.brand }} />
        </View>
      ) : null}
      <View style={{ padding: 10, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>
          {movie.title}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 12 }}>
          {[movie.release_year ? String(movie.release_year) : "", durationLabel].filter(Boolean).join(" · ") ||
            movie.rel_dir ||
            movie.file_name}
        </Text>
      </View>
    </Pressable>
  );
}

function FolderChip({
  label,
  active,
  theme,
  onPress,
  testID,
}: {
  label: string;
  active: boolean;
  theme: ThemeColors;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: active ? theme.brand : theme.card,
        borderWidth: 1,
        borderColor: active ? theme.brand : theme.border,
      }}
    >
      <Text style={{ color: active ? "#ffffff" : theme.text, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}
