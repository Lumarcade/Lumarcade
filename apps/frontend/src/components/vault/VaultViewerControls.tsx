import type { VaultItem } from "@librephotos/api-client";
import { ActionIcon, Badge, Box, Button, Group, Text } from "@mantine/core";
import {
  IconX as Close,
  IconEraser as Eraser,
  IconLogout as MoveOut,
  IconRestore as Restore,
  IconSparkles as Sparkles,
  IconTrash as Trash,
  IconVolume as Volume,
  IconVolumeOff as VolumeOff,
  IconZoomIn as ZoomIn,
  IconZoomOut as ZoomOut,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import classes from "./VaultViewer.module.css";

const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;

export function VaultViewerTopBar({
  item,
  index,
  total,
  inTrash,
  isVideo,
  deleting,
  onRestore,
  onOpenWatermark,
  onOpenAIRestore,
  onMoveOut,
  onConfirmDelete,
  onClose,
}: Readonly<{
  item: VaultItem;
  index: number;
  total: number;
  inTrash: boolean;
  isVideo: boolean;
  deleting: boolean;
  onRestore?: (item: VaultItem) => void;
  onOpenWatermark?: (item: VaultItem) => void;
  onOpenAIRestore?: (item: VaultItem) => void;
  onMoveOut?: (item: VaultItem) => void;
  onConfirmDelete?: () => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <Box className={classes.topBar}>
      <Text fw={500} size="sm" lineClamp={1} title={item.name} className={classes.name}>
        {item.name}
      </Text>
      <Group gap={6} wrap="nowrap">
        <Text size="xs" c="gray.4">
          {t("vault.position", { index: index + 1, total })}
        </Text>
        {inTrash && onRestore ? (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            leftSection={<Restore size={ICON_SIZE.menu} />}
            loading={deleting}
            onClick={() => onRestore(item)}
          >
            {t("vault.restore")}
          </Button>
        ) : null}
        {!inTrash && !isVideo && onOpenWatermark ? (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            leftSection={<Eraser size={ICON_SIZE.menu} />}
            onClick={() => onOpenWatermark(item)}
          >
            {t("vault.watermarkAction")}
          </Button>
        ) : null}
        {!inTrash && onOpenAIRestore ? (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            leftSection={<Sparkles size={ICON_SIZE.menu} />}
            onClick={() => onOpenAIRestore(item)}
          >
            {t("vault.aiRestoreAction")}
          </Button>
        ) : null}
        {!inTrash && onMoveOut ? (
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            leftSection={<MoveOut size={ICON_SIZE.menu} />}
            loading={deleting}
            onClick={() => onMoveOut(item)}
          >
            {t("vault.moveOut")}
          </Button>
        ) : null}
        {onConfirmDelete ? (
          <Button
            variant="subtle"
            color="red"
            size="compact-sm"
            leftSection={<Trash size={ICON_SIZE.menu} />}
            onClick={onConfirmDelete}
          >
            {inTrash ? t("vault.purge") : t("delete")}
          </Button>
        ) : null}
        <ActionIcon variant="subtle" color="gray" aria-label={t("close")} onClick={onClose}>
          <Close size={ICON_SIZE.toolbar} />
        </ActionIcon>
      </Group>
    </Box>
  );
}

export function VaultViewerMediaControls({
  isVideo,
  muted,
  onToggleMute,
  playbackRate,
  onPlaybackRate,
  zoomStep,
  maxZoomStep,
  zoomScale,
  onZoomOut,
  onZoomReset,
  onZoomIn,
}: Readonly<{
  isVideo: boolean;
  muted: boolean;
  onToggleMute: () => void;
  playbackRate: number;
  onPlaybackRate: (rate: number) => void;
  zoomStep: number;
  maxZoomStep: number;
  zoomScale: number;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomIn: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <div className={classes.mediaControls}>
      {isVideo ? (
        <div className={classes.controlPill}>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={muted ? t("vault.unmute") : t("vault.mute")}
            onClick={onToggleMute}
          >
            {muted ? <VolumeOff size={15} /> : <Volume size={15} />}
          </ActionIcon>
          <Text size="xs" c="gray.4">
            {t("vault.playbackSpeed")}
          </Text>
          {PLAYBACK_RATES.map(rate => (
            <Button
              key={rate}
              size="compact-xs"
              variant={playbackRate === rate ? "filled" : "subtle"}
              color={playbackRate === rate ? "brand" : "gray"}
              onClick={() => onPlaybackRate(rate)}
            >
              {`${rate}x`}
            </Button>
          ))}
        </div>
      ) : (
        <div className={classes.controlPill}>
          <Badge size="xs" variant="light" color="gray">
            {t("vault.originalBadge")}
          </Badge>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={t("vault.zoomOut")}
            disabled={zoomStep === 0}
            onClick={onZoomOut}
          >
            <ZoomOut size={15} />
          </ActionIcon>
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            aria-label={t("vault.zoomReset")}
            onClick={onZoomReset}
          >
            {`${Math.round(zoomScale * 100)}%`}
          </Button>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={t("vault.zoomIn")}
            disabled={zoomStep >= maxZoomStep}
            onClick={onZoomIn}
          >
            <ZoomIn size={15} />
          </ActionIcon>
        </div>
      )}
    </div>
  );
}
