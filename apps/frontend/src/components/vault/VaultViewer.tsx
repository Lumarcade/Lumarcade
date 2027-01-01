import type { VaultItem } from "@librephotos/api-client";
import { ActionIcon, Box, Button, Group, Modal, Text } from "@mantine/core";
import { IconChevronRight as Next, IconChevronLeft as Previous } from "@tabler/icons-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import { useVaultPlayback } from "./useVaultPlayback";
import classes from "./VaultViewer.module.css";
import { VaultViewerMediaControls, VaultViewerTopBar } from "./VaultViewerControls";
import { VaultViewerStrip } from "./VaultViewerStrip";

const SWIPE_THRESHOLD_PX = 55;
const DISMISS_THRESHOLD_PX = 100;
const ZOOM_STEPS = [1, 1.5, 2, 3] as const;

type Props = Readonly<{
  items: VaultItem[];
  index: number;
  inTrash?: boolean;
  onClose: () => void;
  onIndex: (index: number) => void;
  onDelete?: (item: VaultItem) => void;
  onMoveOut?: (item: VaultItem) => void;
  onRestore?: (item: VaultItem) => void;
  onOpenWatermark?: (item: VaultItem) => void;
  onOpenAIRestore?: (item: VaultItem) => void;
  deleting: boolean;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  secondsPerItem: number;
}>;

export function VaultViewer({
  items,
  index,
  inTrash = false,
  onClose,
  onIndex,
  onDelete,
  onMoveOut,
  onRestore,
  onOpenWatermark,
  onOpenAIRestore,
  deleting,
  playing,
  onPlayingChange,
  secondsPerItem,
}: Props) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [zoomStep, setZoomStep] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  const item = items[index];
  const isVideo = item?.media_type === "video";
  const zoomScale = ZOOM_STEPS[zoomStep] ?? 1;
  const continuous = playing && !confirming && zoomScale === 1;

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
    setZoomStep(0);
  }, [index]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
      videoRef.current.muted = muted;
    }
  }, [playbackRate, muted, index]);

  if (!item) return null;
  const hasPrevious = index > 0;
  const hasNext = index < items.length - 1;

  const handleTouchStart = (event: React.TouchEvent) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch) touchStartRef.current = { x: touch.clientX, y: touch.clientY, axis: null };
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
    if (start.axis === "x") setDrag({ x: dx, y: 0 });
    else if (start.axis === "y" && dy > 0) setDrag({ x: 0, y: dy });
  };

  const handleTouchEnd = () => {
    const currentDrag = drag;
    touchStartRef.current = null;
    setDrag(null);
    if (!currentDrag) return;
    if (currentDrag.y > DISMISS_THRESHOLD_PX) onClose();
    else if (currentDrag.x < -SWIPE_THRESHOLD_PX && hasNext) onIndex(index + 1);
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
        <VaultViewerTopBar
          item={item}
          index={index}
          total={items.length}
          inTrash={inTrash}
          isVideo={isVideo}
          deleting={deleting}
          onRestore={onRestore}
          onOpenWatermark={onOpenWatermark}
          onOpenAIRestore={onOpenAIRestore}
          onMoveOut={onMoveOut}
          onConfirmDelete={onDelete ? () => setConfirming(true) : undefined}
          onClose={onClose}
        />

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
            ) : isVideo ? (
              <video
                ref={videoRef}
                key={item.id}
                src={item.file_url}
                poster={item.thumb_url ?? undefined}
                className={classes.video}
                controls
                autoPlay
                muted={muted}
                playsInline
                preload="metadata"
                onLoadedMetadata={event => {
                  event.currentTarget.playbackRate = playbackRate;
                  event.currentTarget.muted = muted;
                }}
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
                style={
                  zoomScale > 1 ? { transform: `scale(${zoomScale})`, transition: "transform 160ms ease" } : undefined
                }
                onDoubleClick={() => setZoomStep(prev => (prev === 0 ? 1 : 0))}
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
          {!confirming && !failed ? (
            <VaultViewerMediaControls
              isVideo={isVideo}
              muted={muted}
              onToggleMute={() => setMuted(prev => !prev)}
              playbackRate={playbackRate}
              onPlaybackRate={setPlaybackRate}
              zoomStep={zoomStep}
              maxZoomStep={ZOOM_STEPS.length - 1}
              zoomScale={zoomScale}
              onZoomOut={() => setZoomStep(prev => Math.max(0, prev - 1))}
              onZoomReset={() => setZoomStep(0)}
              onZoomIn={() => setZoomStep(prev => Math.min(ZOOM_STEPS.length - 1, prev + 1))}
            />
          ) : null}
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
