import type { VaultItem } from "@librephotos/api-client";
import { ActionIcon, Box, Button, Group, Modal, Text } from "@mantine/core";
import {
  IconX as Close,
  IconLogout as MoveOut,
  IconChevronRight as Next,
  IconChevronLeft as Previous,
  IconRestore as Restore,
  IconTrash as Trash,
} from "@tabler/icons-react";
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import { useVaultPlayback } from "./useVaultPlayback";
import classes from "./VaultViewer.module.css";
import { VaultViewerStrip } from "./VaultViewerStrip";

const SWIPE_THRESHOLD_PX = 55;
const DISMISS_THRESHOLD_PX = 100;

type Props = Readonly<{
  items: VaultItem[];
  index: number;
  inTrash?: boolean;
  onClose: () => void;
  onIndex: (index: number) => void;
  onDelete?: (item: VaultItem) => void;
  onMoveOut?: (item: VaultItem) => void;
  onRestore?: (item: VaultItem) => void;
  deleting: boolean;
  /** Continuous play: a photo moves on when its time is up, a video when it ends. */
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  secondsPerItem: number;
}>;

/**
 * Full-screen native-style lightbox for the private space: streams from signed URLs, supports
 * keyboard & swipe navigation, pull-down-to-close, a 7/5-item bottom thumbnail strip, confirmed
 * deletion, and continuous play that wraps around the list.
 */
export function VaultViewer({
  items,
  index,
  inTrash = false,
  onClose,
  onIndex,
  onDelete,
  onMoveOut,
  onRestore,
  deleting,
  playing,
  onPlayingChange,
  secondsPerItem,
}: Props) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  const item = items[index];
  const isVideo = item?.media_type === "video";
  const continuous = playing && !confirming;

  const advance = () => {
    if (items.length > 0) onIndex((index + 1) % items.length);
  };

  useVaultPlayback({
    playing: continuous,
    isVideo,
    seconds: secondsPerItem,
    itemId: item?.id ?? 0,
    onAdvance: advance,
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      if (event.key === "ArrowRight" && index < items.length - 1) onIndex(index + 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, items.length, onIndex]);

  useEffect(() => {
    setConfirming(false);
    setFailed(false);
    setDrag(null);
  }, [index]);

  if (!item) return null;
  const hasPrevious = index > 0;
  const hasNext = index < items.length - 1;

  const handleTouchStart = (event: React.TouchEvent) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, axis: null };
  };

  const handleTouchMove = (event: React.TouchEvent) => {
    const start = touchStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (start.axis === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      start.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    }
    if (start.axis === "x") {
      setDrag({ x: dx, y: 0 });
    } else if (start.axis === "y" && dy > 0) {
      setDrag({ x: 0, y: dy });
    }
  };

  const handleTouchEnd = () => {
    const currentDrag = drag;
    touchStartRef.current = null;
    setDrag(null);
    if (!currentDrag) return;
    if (currentDrag.y > DISMISS_THRESHOLD_PX) {
      onClose();
      return;
    }
    if (currentDrag.x < -SWIPE_THRESHOLD_PX && hasNext) onIndex(index + 1);
    else if (currentDrag.x > SWIPE_THRESHOLD_PX && hasPrevious) onIndex(index - 1);
  };

  const dragStyle: React.CSSProperties | undefined = drag
    ? {
        transform: `translate3d(${drag.x}px, ${drag.y}px, 0) scale(${Math.max(0.85, 1 - drag.y / 800)})`,
        opacity: Math.max(0.4, 1 - drag.y / 400),
      }
    : undefined;

  return (
    <Modal opened onClose={onClose} fullScreen padding={0} withCloseButton={false} aria-label={t("vault.viewer")}>
      <div className={classes.modalBody}>
        <Box className={classes.topBar}>
          <Text fw={500} size="sm" lineClamp={1} title={item.name} className={classes.name}>
            {item.name}
          </Text>
          <Group gap={6} wrap="nowrap">
            <Text size="xs" c="gray.4">
              {t("vault.position", { index: index + 1, total: items.length })}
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
            {onDelete ? (
              <Button
                variant="subtle"
                color="red"
                size="compact-sm"
                leftSection={<Trash size={ICON_SIZE.menu} />}
                onClick={() => setConfirming(true)}
              >
                {inTrash ? t("vault.purge") : t("delete")}
              </Button>
            ) : null}
            <ActionIcon variant="subtle" color="gray" aria-label={t("close")} onClick={onClose}>
              <Close size={ICON_SIZE.toolbar} />
            </ActionIcon>
          </Group>
        </Box>

        <Box
          className={classes.stage}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className={classes.mediaWrap} style={dragStyle}>
            {failed ? (
              <Text c="white" size="sm">
                {t("vault.fileUnavailable")}
              </Text>
            ) : item.media_type === "video" ? (
              <video
                key={item.id}
                src={item.file_url}
                poster={item.thumb_url ?? undefined}
                className={classes.video}
                controls
                autoPlay
                playsInline
                preload="metadata"
                onError={() => setFailed(true)}
                onEnded={() => {
                  if (continuous) advance();
                }}
              />
            ) : (
              <img
                key={item.id}
                src={item.file_url}
                alt={item.name}
                className={classes.image}
                onError={() => setFailed(true)}
              />
            )}
            {items[index + 1]?.media_type === "video" ? (
              <video
                key={`preload-${items[index + 1]?.id}`}
                src={items[index + 1]?.file_url}
                preload="metadata"
                muted
                playsInline
                aria-hidden
                style={{ display: "none" }}
              />
            ) : null}
          </div>
          {hasPrevious ? (
            <ActionIcon
              className={classes.step}
              data-side="previous"
              variant="filled"
              color="dark"
              size="lg"
              aria-label={t("vault.previous")}
              onClick={() => onIndex(index - 1)}
            >
              <Previous size={ICON_SIZE.toolbar} />
            </ActionIcon>
          ) : null}
          {hasNext ? (
            <ActionIcon
              className={classes.step}
              data-side="next"
              variant="filled"
              color="dark"
              size="lg"
              aria-label={t("vault.next")}
              onClick={() => onIndex(index + 1)}
            >
              <Next size={ICON_SIZE.toolbar} />
            </ActionIcon>
          ) : null}
        </Box>

        <Box className={classes.bottomBar}>
          {confirming && onDelete ? (
            <div className={classes.confirmBar}>
              <Text size="sm" c="white">
                {inTrash ? t("vault.purgeConfirm") : t("vault.moveToTrash")}
              </Text>
              <Group gap="xs" wrap="nowrap">
                <Button variant="default" size="compact-sm" onClick={() => setConfirming(false)}>
                  {t("cancel")}
                </Button>
                <Button color="red" size="compact-sm" loading={deleting} onClick={() => onDelete(item)}>
                  {inTrash ? t("vault.purge") : t("delete")}
                </Button>
              </Group>
            </div>
          ) : (
            <VaultViewerStrip
              items={items}
              index={index}
              playing={playing}
              onIndex={onIndex}
              onPlayingChange={onPlayingChange}
            />
          )}
        </Box>
      </div>
    </Modal>
  );
}
