import type { DuplicatePhoto } from "@librephotos/api-client";
import { ActionIcon, Badge, Box, Button, Group, Image, Stack, Text, Tooltip } from "@mantine/core";
import { IconCheck, IconMaximize } from "@tabler/icons-react";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { serverAddress } from "../../api_client/urls";
import { useFormatLocale } from "../../hooks/useFormatLocale";
import { parsePhotoTimestamp } from "../../util/dateUtils";
import { formatFileSize } from "../../util/fileSize";
import { PLACEHOLDER_IMAGE } from "../../util/placeholderImage";
import { MediaCard } from "../common/surfaces/MediaCard";
import classes from "./DuplicatesPageContent.module.css";

function formatResolution(width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  return `${width} × ${height}`;
}

function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const totalSeconds = Math.round(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function splitFilePath(filePath: string): { fileName: string; parentDir: string | null } {
  const parts = filePath.split(/[/\\]+/).filter(Boolean);
  const fileName = parts[parts.length - 1] ?? filePath;
  const parentDir = parts.length > 1 ? (parts[parts.length - 2] ?? null) : null;
  return { fileName, parentDir };
}

export function DuplicatePhotoCard({
  photo,
  isSelected,
  onSelect,
  onViewFull,
  showSelectButton = true,
}: {
  photo: DuplicatePhoto;
  isSelected: boolean;
  onSelect: () => void;
  onViewFull: () => void;
  showSelectButton?: boolean;
}) {
  const { t } = useTranslation();
  const locale = useFormatLocale();
  const thumbnailUrl = photo.thumbnail_big_url
    ? `${serverAddress}${photo.thumbnail_big_url}`
    : photo.thumbnail_url
      ? `${serverAddress}${photo.thumbnail_url}`
      : undefined;
  const duration = formatDuration(photo.video_length);
  const pathParts = photo.file_path ? splitFilePath(photo.file_path) : null;

  return (
    <MediaCard padding="sm" className={classes.photoCard} data-selected={isSelected || undefined}>
      <MediaCard.Section className={classes.photoSection}>
        <Box className={classes.preview}>
          <Image
            src={thumbnailUrl}
            alt={t("duplicates.photoalt")}
            fallbackSrc={PLACEHOLDER_IMAGE}
            fit="contain"
            h={200}
            maw="100%"
            mah="100%"
          />
          {photo.is_kept && (
            <Badge size="xs" color="green" pos="absolute" top="4px" left="4px">
              {t("duplicates.original")}
            </Badge>
          )}
          {(photo.video || duration) && (
            <Badge size="xs" color="dark" variant="filled" pos="absolute" bottom="6px" right="6px">
              ▶ {duration ?? t("sidemenu.videos")}
            </Badge>
          )}
        </Box>
        <ActionIcon
          variant="filled"
          color="dark"
          size="sm"
          pos="absolute"
          top="8px"
          right="8px"
          opacity={0.8}
          aria-label={t("viewfull")}
          onClick={e => {
            e.stopPropagation();
            onViewFull();
          }}
        >
          <IconMaximize size={14} />
        </ActionIcon>
      </MediaCard.Section>

      <Stack gap={4} mt="sm" flex={1}>
        <Group justify="space-between">
          <Text size="sm" fw={500}>
            {formatResolution(photo.width, photo.height) ?? t("settings.unknown")}
          </Text>
          <Badge color={photo.size > 1024 * 1024 ? "brand" : "gray"} variant="light">
            {formatFileSize(photo.size, locale)}
          </Badge>
        </Group>

        {(photo.file_type || duration) && (
          <Group gap="xs">
            {photo.file_type && (
              <Badge size="xs" variant="outline" color="gray">
                {photo.file_type}
              </Badge>
            )}
            {duration && (
              <Badge size="xs" variant="light" color="gray">
                ⏱ {duration}
              </Badge>
            )}
          </Group>
        )}

        {photo.camera && (
          <Text size="xs" c="dimmed">
            📷 {photo.camera}
          </Text>
        )}

        {photo.exif_timestamp && (
          <Text size="xs" c="dimmed">
            📅 {parsePhotoTimestamp(photo.exif_timestamp).toLocaleString(DateTime.DATETIME_SHORT)}
          </Text>
        )}

        {photo.file_path && pathParts && (
          <Tooltip label={photo.file_path} multiline w={320}>
            <Box>
              <Text size="xs" c="dimmed" lineClamp={1}>
                📄 {pathParts.fileName}
              </Text>
              {pathParts.parentDir && (
                <Text size="xs" c="dimmed" lineClamp={1}>
                  📁 {pathParts.parentDir}
                </Text>
              )}
            </Box>
          </Tooltip>
        )}

        {showSelectButton && (
          <Stack gap={4} mt="auto">
            {!isSelected && (
              <Badge size="xs" variant="light" color="red" fullWidth>
                {t("duplicates.willTrash")}
              </Badge>
            )}
            <Button
              // The kept copy is tonal in the accent, the others quiet: no filled button outside a dialog
              variant={isSelected ? "light" : "default"}
              leftSection={isSelected ? <IconCheck size={16} /> : null}
              onClick={onSelect}
              fullWidth
              size="sm"
            >
              {isSelected ? t("duplicates.selected") : t("duplicates.select")}
            </Button>
          </Stack>
        )}
      </Stack>
    </MediaCard>
  );
}
