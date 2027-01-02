import { Button, Group, SegmentedControl, Select, Stack, Text, TextInput, Title } from "@mantine/core";
import { IconMovie, IconRefresh, IconSearch, IconSparkles } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ContentCard } from "../common/surfaces/ContentCard";

export function MoviePaginationBar({
  page,
  pageSize,
  total,
  hasMore,
  isFetching,
  onPageChange,
}: Readonly<{
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  isFetching: boolean;
  onPageChange: (nextPage: number) => void;
}>) {
  const { t } = useTranslation();
  if (page <= 1 && !hasMore && total <= pageSize) return null;

  const totalPages = Math.max(page + (hasMore ? 1 : 0), Math.ceil(total / pageSize), 1);

  return (
    <Group justify="space-between" wrap="wrap" gap="xs" pt="xs">
      <Text size="xs" c="dimmed">
        {t("movies.paginationSummary", { page, totalPages, total })}
      </Text>
      <Group gap="xs">
        <Button
          size="xs"
          variant="default"
          disabled={page <= 1 || isFetching}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          {t("movies.prevPage")}
        </Button>
        <Button size="xs" variant="default" disabled={!hasMore || isFetching} onClick={() => onPageChange(page + 1)}>
          {t("movies.nextPage")}
        </Button>
      </Group>
    </Group>
  );
}

export function MovieSetupCard({
  setupPath,
  loading,
  onPathChange,
  onSaveAndScan,
}: Readonly<{
  setupPath: string;
  loading: boolean;
  onPathChange: (value: string) => void;
  onSaveAndScan: () => void;
}>) {
  const { t } = useTranslation();
  return (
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
            onChange={e => onPathChange(e.currentTarget.value)}
            style={{ flex: "1 1 320px" }}
          />
          <Button leftSection={<IconRefresh size={16} />} loading={loading} onClick={onSaveAndScan}>
            {t("movies.saveAndScan")}
          </Button>
        </Group>
      </Stack>
    </ContentCard>
  );
}

export function MovieFilterBar({
  search,
  onSearchChange,
  year,
  onYearChange,
  years,
  genre,
  onGenreChange,
  genres,
  folderFilter,
  onFolderChange,
  folders,
  viewMode,
  onViewModeChange,
  scanning,
  scraping,
  onRescan,
  onScrape,
}: Readonly<{
  search: string;
  onSearchChange: (val: string) => void;
  year: string | null;
  onYearChange: (val: string | null) => void;
  years: { value: string; label: string }[];
  genre: string | null;
  onGenreChange: (val: string | null) => void;
  genres: { value: string; label: string }[];
  folderFilter: string | null;
  onFolderChange: (val: string | null) => void;
  folders: string[];
  viewMode: "all" | "folders";
  onViewModeChange: (val: "all" | "folders") => void;
  scanning: boolean;
  scraping: boolean;
  onRescan: () => void;
  onScrape: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <Group justify="space-between" wrap="wrap" gap="sm">
      <Group gap="xs" wrap="wrap">
        <TextInput
          placeholder={t("movies.searchPlaceholder")}
          leftSection={<IconSearch size={15} />}
          value={search}
          onChange={e => onSearchChange(e.currentTarget.value)}
          w={220}
        />
        <Select
          placeholder={t("movies.yearFilter")}
          data={years}
          value={year}
          onChange={onYearChange}
          clearable
          w={110}
        />
        <Select
          placeholder={t("movies.genreFilter")}
          data={genres}
          value={genre}
          onChange={onGenreChange}
          clearable
          w={120}
        />
        {folders.length > 0 && (
          <Select
            placeholder={t("movies.folderFilter")}
            data={folders}
            value={folderFilter}
            onChange={onFolderChange}
            clearable
            w={160}
          />
        )}
      </Group>

      <Group gap="xs" wrap="wrap">
        <SegmentedControl
          size="xs"
          value={viewMode}
          onChange={val => onViewModeChange(val === "folders" ? "folders" : "all")}
          data={[
            { value: "all", label: t("movies.viewAll") },
            { value: "folders", label: t("movies.viewFolders") },
          ]}
        />
        <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} loading={scanning} onClick={onRescan}>
          {t("movies.rescan")}
        </Button>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconSparkles size={14} />}
          loading={scraping}
          onClick={onScrape}
        >
          {t("movies.scrape")}
        </Button>
      </Group>
    </Group>
  );
}
