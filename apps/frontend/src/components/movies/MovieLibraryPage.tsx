import type { MovieItem } from "@librephotos/api-client";
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconFolder, IconMovie, IconPlayerPlay, IconRefresh, IconSearch, IconSparkles } from "@tabler/icons-react";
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
import { ContentCard } from "../common/surfaces/ContentCard";
import { MediaCard } from "../common/surfaces/MediaCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";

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
  const [year, setYear] = useState<string | null>(null);
  const [genre, setGenre] = useState<string | null>(null);
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"all" | "folders">("all");

  const { data, isLoading } = useMoviesQuery({
    q: search.trim() || undefined,
    year: year ?? undefined,
    genre: genre ?? undefined,
    folder: folderFilter ?? undefined,
  });

  const handleSaveAndScan = () => {
    const trimmed = setupPath.trim();
    if (!trimmed) return;
    updateConfig.mutate(
      { root_path: trimmed },
      {
        onSuccess: () => {
          scanMovies.mutate(undefined, {
            onSuccess: res => {
              notification.info(t("movies.scanDone", { scanned: res.scanned, added: res.added }));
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
      onSuccess: res => {
        notification.info(t("movies.scanDone", { scanned: res.scanned, added: res.added }));
      },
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
          <ContentCard data-testid="movie-setup-card">
            <Stack gap="sm">
              <Group gap="xs">
                <IconMovie size={20} />
                <Title order={4}>{t("movies.setupTitle")}</Title>
              </Group>
              <Text size="sm" c="dimmed">
                {t("movies.setupDesc")}
              </Text>
              <Group align="flex-end" wrap="wrap">
                <TextInput
                  label={t("movies.rootPathLabel")}
                  placeholder={t("movies.rootPathPlaceholder")}
                  value={setupPath}
                  onChange={e => setSetupPath(e.currentTarget.value)}
                  style={{ flex: "1 1 320px" }}
                />
                <Button
                  leftSection={<IconRefresh size={16} />}
                  loading={updateConfig.isPending || scanMovies.isPending}
                  onClick={handleSaveAndScan}
                >
                  {t("movies.saveAndScan")}
                </Button>
              </Group>
            </Stack>
          </ContentCard>
        ) : (
          <>
            <Group justify="space-between" wrap="wrap" gap="sm">
              <Group gap="xs" wrap="wrap">
                <TextInput
                  placeholder={t("movies.searchPlaceholder")}
                  leftSection={<IconSearch size={15} />}
                  value={search}
                  onChange={e => setSearch(e.currentTarget.value)}
                  w={220}
                />
                <Select
                  placeholder={t("movies.yearFilter")}
                  data={years}
                  value={year}
                  onChange={setYear}
                  clearable
                  w={110}
                />
                <Select
                  placeholder={t("movies.genreFilter")}
                  data={genres}
                  value={genre}
                  onChange={setGenre}
                  clearable
                  w={120}
                />
                {folders.length > 0 && (
                  <Select
                    placeholder={t("movies.folderFilter")}
                    data={folders}
                    value={folderFilter}
                    onChange={setFolderFilter}
                    clearable
                    w={160}
                  />
                )}
              </Group>

              <Group gap="xs" wrap="wrap">
                <SegmentedControl
                  size="xs"
                  value={viewMode}
                  onChange={val => setViewMode(val === "folders" ? "folders" : "all")}
                  data={[
                    { value: "all", label: t("movies.viewAll") },
                    { value: "folders", label: t("movies.viewFolders") },
                  ]}
                />
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconRefresh size={14} />}
                  loading={scanMovies.isPending}
                  onClick={handleRescan}
                >
                  {t("movies.rescan")}
                </Button>
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconSparkles size={14} />}
                  loading={scrapeMovies.isPending}
                  onClick={handleScrape}
                >
                  {t("movies.scrape")}
                </Button>
              </Group>
            </Group>

            {continueWatching.length > 0 && !search && !year && !genre && !folderFilter && (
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

            {!isLoading && items.length === 0 && (
              <Alert icon={<IconMovie size={16} />} variant="light">
                {t("movies.empty")}
              </Alert>
            )}

            {viewMode === "all" ? (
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
          </>
        )}
      </PageBody>
    </>
  );
}
