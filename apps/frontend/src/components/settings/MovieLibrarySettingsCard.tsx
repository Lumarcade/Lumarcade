import { Badge, Button, Group, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { IconMovie, IconRefresh } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMovieConfigQuery, useScanMoviesMutation, useUpdateMovieConfigMutation } from "../../api_client/movies";
import { notification } from "../../service/notifications";
import { isPrivateDoor } from "../../util/privateDoor";
import { SettingsCard } from "./SettingsCard";

export function MovieLibrarySettingsCard() {
  const { t } = useTranslation();
  const { data } = useMovieConfigQuery();
  const update = useUpdateMovieConfigMutation();
  const scan = useScanMoviesMutation();

  const [rootPath, setRootPath] = useState("");
  const [tmdbKey, setTmdbKey] = useState("");

  useEffect(() => {
    if (data) {
      setRootPath(data.root_path);
    }
  }, [data]);

  if (isPrivateDoor() || !data) {
    return null;
  }

  const handleSave = () => {
    update.mutate(
      {
        root_path: rootPath.trim(),
        ...(tmdbKey.trim() ? { tmdb_api_key: tmdbKey.trim(), tmdb_enabled: true } : {}),
      },
      {
        onSuccess: () => {
          setTmdbKey("");
          notification.info(t("movies.settingsSaved"));
        },
        onError: () => {
          notification.requestFailed(t("movies.title"), t("movies.saveError"));
        },
      }
    );
  };

  return (
    <SettingsCard data-testid="movie-library-settings-card">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconMovie size={18} />
            <Title order={4}>{t("movies.settingsTitle")}</Title>
          </Group>
          <Badge size="sm" variant="light" color={data.has_tmdb_key ? "green" : "gray"}>
            {data.has_tmdb_key ? t("movies.tmdbReady") : t("movies.tmdbOptional")}
          </Badge>
        </Group>

        <Text size="sm" c="dimmed">
          {t("movies.settingsDesc")}
        </Text>

        <TextInput
          label={t("movies.rootPathLabel")}
          placeholder={t("movies.rootPathPlaceholder")}
          value={rootPath}
          onChange={e => setRootPath(e.currentTarget.value)}
        />

        <PasswordInput
          label={t("movies.tmdbKeyLabel")}
          description={t("movies.tmdbKeyDesc")}
          placeholder={data.has_tmdb_key ? t("movies.tmdbKeySavedPlaceholder") : ""}
          value={tmdbKey}
          onChange={e => setTmdbKey(e.currentTarget.value)}
        />

        <Group gap="xs">
          <Button size="xs" loading={update.isPending} onClick={handleSave}>
            {t("movies.saveConfig")}
          </Button>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconRefresh size={14} />}
            loading={scan.isPending}
            onClick={() =>
              scan.mutate(undefined, {
                onSuccess: res => notification.info(t("movies.scanDone", { scanned: res.scanned, added: res.added })),
              })
            }
          >
            {t("movies.rescan")}
          </Button>
        </Group>
      </Stack>
    </SettingsCard>
  );
}
