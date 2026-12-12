import React, { memo } from "react";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { convertedUrl } from "../../util/videoPlayback";
import { VideoPlayer } from "../lightbox/VideoPlayer";
import classes from "./ReelsFeed.module.css";
import type { ReelsPhoto } from "./useReelsQueue";

export type ReelSlot = "active" | "adjacent" | "far";

type ReelSlideProps = {
  photo: ReelsPhoto;
  slot: ReelSlot;
  muted: boolean;
  preloadNext?: boolean;
  onMutedChange: (muted: boolean) => void;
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
  preloadNext = false,
  onMutedChange,
  onEnded,
  onPlay,
}: ReelSlideProps) {
  const hash = photo.image_hash || photo.id;
  const posterUrl = mediaUrl.bigThumbnail(hash);
  const videoUrl = mediaUrl.video(hash);

  if (slot === "far") {
    return null;
  }

  if (slot === "adjacent") {
    return (
      <>
        <img data-testid="reels-poster" src={posterUrl} alt="" className={classes.poster} />
        {preloadNext && (
          <video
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
        controls
        playing
        muted={muted}
        onMutedChange={onMutedChange}
        onEnded={onEnded}
      />
    </div>
  );
});
