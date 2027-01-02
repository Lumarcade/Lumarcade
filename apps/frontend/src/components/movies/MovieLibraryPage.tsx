import type { MovieItem, MovieScanResponse } from "@librephotos/api-client";
import { Alert, Badge, Box, Button, Group, Image, Progress, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconAlertCircle, IconFolder, IconMovie, IconPlayerPlay } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  moviePosterUrl,
  useMovieConfigQuery,
  useMoviesQuery,
  useScanMoviesMutation,
  useScrapeMoviesMutation,
  useUpdateMovieConfigMutation,
} from "../../api_client/movies";
import { notification } from "../../service/notifications";
import { MediaCard } from "../common/surfaces/MediaCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";
import { MovieFilterBar, MoviePaginationBar, MovieSetupCard } from "./MovieLibraryControls";

const MOVIE_SEARCH_DEBOUNCE_MS = 300;
const MOVIE_PAGE_SIZE = 48;

function notifyScanResult(res: MovieScanResponse, t: ReturnType<typeof useTranslation>["t"]): void {
  if (res.incomplete || res.skipped_prune) {
    notification.warning(t("movies.scanIncompleteWarning", { scanned: res.scanned, added: res.added }));
  } else {
    notification.info(t("movies.scanDone", { scanned: res.scanned, added: res.added }));
  }
}

function progressPercent(movie: MovieItem): number {
  if (!movie.duration_sec || movie.duration_sec <= 0) return 0;
  return Math.min(100, Math.round((movie.position_sec / movie.duration_sec) * 100));
}

function MoviePosterCard({ movie }: Readonly<{ movie: MovieItem }>) {
  const { t } = useTranslation();
  const pct = progressPercent(movie);
  return (
    <Link
      to="/movies/$id"
      params={{ id: String(movie.id) }}
      style={{ textDecoration: "none", color: "inherit", display: "block" }}
    >
      <MediaCard padding="xs">
        <MediaCard.Section pos="relative">
          <Box
            h={220}
            style={{
              background: "var(--mantine-color-dark-6)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
            }}
          >
            {movie.has_poster ? (
              <Image src={moviePosterUrl(movie.id)} alt={movie.title} h={220} w="100%" fit="cover" />
            ) : (
              <IconMovie size={44} opacity={0.45} />
            )}
          </Box>
          {movie.rating !== null && (
            <Badge pos="absolute" top={8} right={8} color="orange" variant="filled" size="sm">
              {movie.rating.toFixed(1)}
            </Badge>
          )}
          {pct > 0 && (
            <Box pos="absolute" bottom={0} left={0} right={0}>
              <Progress value={pct} size="xs" radius={0} />
            </Box>
          )}
        </MediaCard.Section>

        <Stack gap={2} mt="xs">
          <Text fw={600} size="sm" lineClamp={1}>
            {movie.title}
          </Text>
          <Group gap={6} wrap="wrap">
            {movie.release_year !== null && (
              <Text size="xs" c="dimmed">
                {movie.release_year}
              </Text>
            )}
            {movie.rel_dir && (
              <Text size="xs" c="dimmed" lineClamp={1}>
                {movie.rel_dir}
              </Text>
            )}
            {movie.subtitles.length > 0 && (
              <Badge size="xs" variant="light">
                {t("movies.subBadge", { count: movie.subtitles.length })}
              </Badge>
            )}
          </Group>
        </Stack>
      </MediaCard>
    </Link>
  );
}

export function MovieLibraryPage() {
  const { t } = useTranslation();
  const { data: config, isLoading: loadingConfig } = useMovieConfigQuery();
  const updateConfig = useUpdateMovieConfigMutation();
  const scanMovies = useScanMoviesMutation();
  const scrapeMovies = useScrapeMoviesMutation();

  const [setupPath, setSetupPath] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, MOVIE_SEARCH_DEBOUNCE_MS);
  const [year, setYear] = useState<string | null>(null);
  const [genre, setGenre] = useState<string | null>(null);
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"all" | "folders">("all");

  const trimmedQuery = debouncedSearch.trim();
  const filterKey = `${trimmedQuery}|${year ?? ""}|${genre ?? ""}|${folderFilter ?? ""}`;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });

  const { data, isLoading, isFetching, isError, refetch } = useMoviesQuery({
    q: trimmedQuery || undefined,
    year: year ?? undefined,
    genre: genre ?? undefined,
    folder: folderFilter ?? undefined,
    page,
    page_size: MOVIE_PAGE_SIZE,
  });

  const handleSaveAndScan = () => {
    const trimmed = setupPath.trim();
    if (!trimmed) return;
    updateConfig.mutate(
      { root_path: trimmed },
      {
        onSuccess: () => {
          scanMovies.mutate(undefined, {
            onSuccess: res => notifyScanResult(res, t),
            onError: () => {
              notification.requestFailed(t("movies.title"), t("movies.scanError"));
            },
          });
        },
        onError: () => {
          notification.requestFailed(t("movies.title"), t("movies.saveError"));
        },
      }
    );
  };

  const handleRescan = () => {
    scanMovies.mutate(undefined, {
      onSuccess: res => notifyScanResult(res, t),
      onError: () => {
        notification.requestFailed(t("movies.title"), t("movies.scanError"));
      },
    });
  };

  const handleScrape = () => {
    scrapeMovies.mutate(undefined, {
      onSuccess: res => {
        if (!res.configured) {
          notification.info(t("movies.tmdbNotConfigured"));
          return;
        }
        notification.info(t("movies.scrapeDone", { scraped: res.scraped, skipped: res.skipped }));
      },
      onError: () => {
        notification.requestFailed(t("movies.title"), t("movies.scrapeError"));
      },
    });
  };

  const items = data?.items ?? [];
  const total = data?.total ?? items.length;
  const pageSize = data?.page_size && data.page_size > 0 ? data.page_size : MOVIE_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const hasMore = data?.has_more ?? page < totalPages;
  const continueWatching = data?.continue_watching ?? [];
  const folders = data?.folders ?? [];
  const years = (data?.years ?? []).map(y => ({ value: String(y), label: String(y) }));
  const genres = (data?.genres ?? []).map(g => ({ value: g, label: g }));

  const isUnconfigured = !loadingConfig && (!config || !config.root_path);

  const groupedByFolder = items.reduce<Record<string, MovieItem[]>>((acc, movie) => {
    const key = movie.rel_dir || t("movies.rootFolder");
    acc[key] = acc[key] ? [...acc[key], movie] : [movie];
    return acc;
  }, {});

  return (
    <>
      <PageHeader title={t("movies.title")} subtitle={t("movies.subtitle")} />
      <PageBody gap="lg">
        {isUnconfigured ? (
          <MovieSetupCard
            setupPath={setupPath}
            loading={updateConfig.isPending || scanMovies.isPending}
            onPathChange={setSetupPath}
            onSaveAndScan={handleSaveAndScan}
          />
        ) : (
          <>
            <MovieFilterBar
              search={search}
              onSearchChange={setSearch}
              year={year}
              onYearChange={setYear}
              years={years}
              genre={genre}
              onGenreChange={setGenre}
              genres={genres}
              folderFilter={folderFilter}
              onFolderChange={setFolderFilter}
              folders={folders}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              scanning={scanMovies.isPending}
              scraping={scrapeMovies.isPending}
              onRescan={handleRescan}
              onScrape={handleScrape}
            />

            {!isError &&
              continueWatching.length > 0 &&
              !trimmedQuery &&
              !year &&
              !genre &&
              !folderFilter &&
              page === 1 && (
                <Stack gap="xs">
                  <Group gap="xs">
                    <IconPlayerPlay size={18} />
                    <Title order={4}>{t("movies.continueWatching")}</Title>
                  </Group>
                  <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="md">
                    {continueWatching.slice(0, 5).map(movie => (
                      <MoviePosterCard key={`cw-${movie.id}`} movie={movie} />
                    ))}
                  </SimpleGrid>
                </Stack>
              )}

            {isError ? (
              <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />} data-testid="movies-error-alert">
                <Stack gap="xs" align="flex-start">
                  <Text size="sm">{t("movies.loadError")}</Text>
                  <Button size="xs" variant="light" color="red" loading={isFetching} onClick={() => void refetch()}>
                    {t("movies.retryBtn")}
                  </Button>
                </Stack>
              </Alert>
            ) : !isLoading && items.length === 0 ? (
              <Alert icon={<IconMovie size={16} />} variant="light">
                {t("movies.empty")}
              </Alert>
            ) : viewMode === "all" ? (
              <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="md">
                {items.map(movie => (
                  <MoviePosterCard key={movie.id} movie={movie} />
                ))}
              </SimpleGrid>
            ) : (
              <Stack gap="lg">
                {Object.entries(groupedByFolder).map(([folderName, list]) => (
                  <Stack key={folderName} gap="xs">
                    <Group gap="xs">
                      <IconFolder size={18} />
                      <Title order={5}>{folderName}</Title>
                      <Badge size="xs" variant="light">
                        {list.length}
                      </Badge>
                    </Group>
                    <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="md">
                      {list.map(movie => (
                        <MoviePosterCard key={movie.id} movie={movie} />
                      ))}
                    </SimpleGrid>
                  </Stack>
                ))}
              </Stack>
            )}

            {!isError && (
              <MoviePaginationBar
                page={page}
                pageSize={pageSize}
                total={total}
                hasMore={hasMore}
                isFetching={isFetching}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
