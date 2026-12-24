import { ActionIcon, Menu } from "@mantine/core";
import {
  IconFolderPlus,
  IconHeart,
  IconHeartFilled,
  IconInfoCircle,
  IconLibraryPhoto,
  IconTrash,
} from "@tabler/icons-react";
import { memo, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { convertedUrl } from "../../util/videoPlayback";
import { releaseVideoElement } from "../lightbox/useReelsPlayerSync";
import { VideoPlayer } from "../lightbox/VideoPlayer";
import classes from "./ReelsFeed.module.css";
import type { ReelsPhoto } from "./useReelsQueue";

export type ReelSlot = "active" | "adjacent" | "far";

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function shouldPreloadNextVideo(): boolean {
  if (typeof navigator !== "undefined") {
    if (/iPad|iPhone|iPod|Android|Mobile/i.test(navigator.userAgent)) return false;
    if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return false;
  }
  if (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse), (max-width: 768px)")?.matches) {
    return false;
  }
  return true;
}

type ReelSlideProps = {
  photo: ReelsPhoto;
  slot: ReelSlot;
  muted: boolean;
  playbackRate: number;
  initialTime?: number;
  isFavorite: boolean;
  preloadNext?: boolean;
  countdownActive?: boolean;
  onMutedChange: (muted: boolean) => void;
  onPlaybackRateChange: (rate: number) => void;
  onTimeChange: (currentTime: number, duration: number, ended: boolean) => void;
  onToggleFavorite: () => void;
  onOpenInfo?: () => void;
  onAddToAlbum?: () => void;
  onMoveFolder?: () => void;
  onMoveToTrash?: () => void;
  onEnded: () => void;
  onPlay: () => void;
};

/**
 * A single full-viewport slide in the vertical Reels stream.
 * Only the active slide mounts VideoPlayer; adjacent slides show a poster
 * (plus a hidden metadata preloader for the next slide); distant slides
 * unmount media to keep decoder memory bounded.
 */
export const ReelSlide = memo(function ReelSlide({
  photo,
  slot,
  muted,
  playbackRate,
  initialTime = 0,
  isFavorite,
  preloadNext = false,
  countdownActive = false,
  onMutedChange,
  onPlaybackRateChange,
  onTimeChange,
  onToggleFavorite,
  onOpenInfo,
  onAddToAlbum,
  onMoveFolder,
  onMoveToTrash,
  onEnded,
  onPlay,
}: ReelSlideProps) {
  const { t } = useTranslation();
  const hash = photo.image_hash || photo.id;
  const posterUrl = mediaUrl.bigThumbnail(hash);
  const videoUrl = mediaUrl.video(hash);
  const preloadVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const preloadEl = preloadVideoRef.current;
    return () => {
      releaseVideoElement(preloadEl);
    };
  }, [videoUrl, slot, preloadNext]);

  if (slot === "far") {
    return null;
  }

  if (slot === "adjacent") {
    return (
      <>
        <img data-testid="reels-poster" src={posterUrl} alt="" className={classes.poster} />
        {preloadNext && shouldPreloadNextVideo() && (
          <video
            ref={preloadVideoRef}
            data-testid="reels-preload"
            src={videoUrl}
            preload="metadata"
            muted
            playsInline
            aria-hidden
            className={classes.preloadVideo}
          />
        )}
      </>
    );
  }

  return (
    <div className={classes.playerFrame} onPlayCapture={onPlay}>
      <VideoPlayer
        url={videoUrl}
        fallbackUrl={convertedUrl(videoUrl)}
        posterUrl={posterUrl}
        mediaHash={hash}
        height="100%"
        controls={!countdownActive}
        playing
        muted={muted}
        playbackRate={playbackRate}
        initialTime={initialTime}
        onMutedChange={onMutedChange}
        onPlaybackRateChange={onPlaybackRateChange}
        onTimeChange={onTimeChange}
        onEnded={onEnded}
      />
      <div
        className={classes.sideActions}
        onClick={event => event.stopPropagation()}
        onTouchStart={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
      >
        <ActionIcon
          data-testid="reels-favorite-btn"
          variant="subtle"
          size="xl"
          radius="xl"
          aria-label={isFavorite ? t("reels.unfavorite") : t("reels.favorite")}
          aria-pressed={isFavorite}
          className={isFavorite ? `${classes.actionButton} ${classes.favoriteActive}` : classes.actionButton}
          onClick={onToggleFavorite}
        >
          {isFavorite ? <IconHeartFilled size={22} /> : <IconHeart size={22} />}
        </ActionIcon>

        <Menu position="left-end" withinPortal>
          <Menu.Target>
            <button
              type="button"
              data-testid="reels-speed-btn"
              aria-label={t("lightbox.video.speed")}
              className={classes.speedButton}
            >
              {playbackRate}×
            </button>
          </Menu.Target>
          <Menu.Dropdown>
            {PLAYBACK_RATES.map(rate => (
              <Menu.Item
                key={rate}
                data-active={Math.abs(playbackRate - rate) < 0.01 ? "true" : undefined}
                onClick={() => onPlaybackRateChange(rate)}
              >
                {rate === 1 ? t("lightbox.video.speednormal") : `${rate}×`}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>

        {onOpenInfo && (
          <ActionIcon
            data-testid="reels-info-btn"
            variant="subtle"
            size="xl"
            radius="xl"
            aria-label={t("reels.info")}
            className={classes.actionButton}
            onClick={onOpenInfo}
          >
            <IconInfoCircle size={21} />
          </ActionIcon>
        )}

        {(onAddToAlbum || onMoveFolder) && (
          <Menu position="left-end" withinPortal>
            <Menu.Target>
              <ActionIcon
                data-testid="reels-album-btn"
                variant="subtle"
                size="xl"
                radius="xl"
                aria-label={t("reels.addToAlbum")}
                className={classes.actionButton}
              >
                <IconFolderPlus size={21} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {onAddToAlbum && (
                <Menu.Item leftSection={<IconLibraryPhoto size={15} />} onClick={onAddToAlbum}>
                  {t("selectionactions.album")}
                </Menu.Item>
              )}
              {onMoveFolder && (
                <Menu.Item leftSection={<IconFolderPlus size={15} />} onClick={onMoveFolder}>
                  {t("selectionactions.movetofolder")}
                </Menu.Item>
              )}
            </Menu.Dropdown>
          </Menu>
        )}

        {onMoveToTrash && (
          <ActionIcon
            data-testid="reels-trash-btn"
            variant="subtle"
            size="xl"
            radius="xl"
            aria-label={t("reels.moveToTrash")}
            className={classes.actionButton}
            onClick={onMoveToTrash}
          >
            <IconTrash size={21} />
          </ActionIcon>
        )}
      </div>
    </div>
  );
});
