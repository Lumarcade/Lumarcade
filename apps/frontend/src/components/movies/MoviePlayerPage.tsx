import { Alert, Badge, Box, Button, Group, Image, Select, Stack, Text, Title } from "@mantine/core";
import { IconArrowLeft, IconMovie, IconSparkles } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  moviePosterUrl,
  movieStreamUrl,
  movieSubtitleUrl,
  useMovieDetailQuery,
  useScrapeMoviesMutation,
  useUpdateMovieProgressMutation,
} from "../../api_client/movies";
import { notification } from "../../service/notifications";
import { ContentCard } from "../common/surfaces/ContentCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";

const SPEED_OPTIONS = [
  { value: "0.5", label: "0.5x" },
  { value: "0.75", label: "0.75x" },
  { value: "1", label: "1.0x" },
  { value: "1.25", label: "1.25x" },
  { value: "1.5", label: "1.5x" },
  { value: "2", label: "2.0x" },
];

export function MoviePlayerPage({ movieId }: Readonly<{ movieId: number }>) {
  const { t } = useTranslation();
  const { data: movie, isLoading } = useMovieDetailQuery(movieId);
  const saveProgress = useUpdateMovieProgressMutation(movieId);
  const scrape = useScrapeMoviesMutation();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resumedRef = useRef(false);
  const lastReportRef = useRef(0);

  const [speed, setSpeed] = useState("1");
  const [activeSub, setActiveSub] = useState<string>("off");

  const reportProgress = useCallback(
    (force = false) => {
      const el = videoRef.current;
      if (!el || !Number.isFinite(el.currentTime) || el.currentTime <= 0) return;
      const now = Date.now();
      if (!force && now - lastReportRef.current < 10_000) return;
      lastReportRef.current = now;
      saveProgress.mutate({
        position_sec: el.currentTime,
        duration_sec: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined,
      });
    },
    [saveProgress]
  );

  useEffect(() => {
    const el = videoRef.current;
    if (el) {
      el.playbackRate = Number(speed);
    }
  }, [speed]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const { textTracks } = el;
    for (let i = 0; i < textTracks.length; i += 1) {
      const track = textTracks[i];
      if (track) {
        track.mode = String(i) === activeSub ? "showing" : "disabled";
      }
    }
  }, [activeSub, movie?.subtitles.length]);

  useEffect(
    () => () => {
      reportProgress(true);
    },
    [reportProgress]
  );

  if (isLoading) {
    return null;
  }

  if (!movie) {
    return (
      <PageBody>
        <Alert icon={<IconMovie size={16} />}>{t("movies.notFound")}</Alert>
      </PageBody>
    );
  }

  const subOptions = [
    { value: "off", label: t("movies.subtitleOff") },
    ...movie.subtitles.map(s => ({ value: String(s.index), label: s.label })),
  ];

  return (
    <>
      <PageHeader title={movie.title} subtitle={movie.file_name} />
      <PageBody gap="md">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Button component={Link} to="/movies" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />}>
            {t("movies.backToLibrary")}
          </Button>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconSparkles size={14} />}
            loading={scrape.isPending}
            onClick={() =>
              scrape.mutate(movie.id, {
                onSuccess: res => {
                  if (!res.configured) {
                    notification.info(t("movies.tmdbNotConfigured"));
                  } else {
                    notification.info(t("movies.scrapeDone", { scraped: res.scraped, skipped: res.skipped }));
                  }
                },
              })
            }
          >
            {t("movies.scrapeOne")}
          </Button>
        </Group>

        <ContentCard padding="xs">
          <Box bg="black" style={{ borderRadius: 8, overflow: "hidden" }}>
            <video
              ref={videoRef}
              controls
              playsInline
              style={{ width: "100%", maxHeight: "72vh", display: "block" }}
              src={movieStreamUrl(movie.id)}
              poster={movie.has_poster ? moviePosterUrl(movie.id) : undefined}
              onLoadedMetadata={() => {
                const el = videoRef.current;
                if (el && !resumedRef.current && movie.position_sec > 5) {
                  el.currentTime = movie.position_sec;
                  resumedRef.current = true;
                }
                if (el) {
                  el.playbackRate = Number(speed);
                }
              }}
              onTimeUpdate={() => reportProgress(false)}
              onPause={() => reportProgress(true)}
            >
              {movie.subtitles.map(sub => (
                <track
                  key={sub.index}
                  kind="subtitles"
                  label={sub.label}
                  src={movieSubtitleUrl(movie.id, sub.index)}
                  default={String(sub.index) === activeSub}
                />
              ))}
            </video>
          </Box>

          <Group justify="flex-end" mt="xs" gap="sm" wrap="wrap">
            <Select
              size="xs"
              label={t("movies.subtitleTrack")}
              data={subOptions}
              value={activeSub}
              onChange={val => setActiveSub(val ?? "off")}
              w={150}
            />
            <Select
              size="xs"
              label={t("movies.playbackSpeed")}
              data={SPEED_OPTIONS}
              value={speed}
              onChange={val => setSpeed(val ?? "1")}
              w={100}
            />
          </Group>
        </ContentCard>

        <ContentCard>
          <Group align="flex-start" wrap="wrap" gap="md">
            {movie.has_poster && (
              <Image src={moviePosterUrl(movie.id)} alt={movie.title} w={130} h={195} radius="sm" fit="cover" />
            )}
            <Stack gap="xs" flex="1 1 260px">
              <Group gap="xs" wrap="wrap">
                <Title order={4}>{movie.title}</Title>
                {movie.release_year !== null && <Badge variant="light">{movie.release_year}</Badge>}
                {movie.rating !== null && (
                  <Badge color="orange" variant="filled">
                    {movie.rating.toFixed(1)}
                  </Badge>
                )}
                {movie.genres.map(g => (
                  <Badge key={g} variant="outline" size="sm">
                    {g}
                  </Badge>
                ))}
              </Group>
              <Text size="sm" c="dimmed">
                {movie.overview || t("movies.noOverview")}
              </Text>
              <Text size="xs" c="dimmed">
                {movie.rel_dir ? `${movie.rel_dir} / ${movie.file_name}` : movie.file_name}
              </Text>
            </Stack>
          </Group>
        </ContentCard>
      </PageBody>
    </>
  );
}
