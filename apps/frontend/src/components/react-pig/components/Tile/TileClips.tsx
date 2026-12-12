import React, { useCallback, useEffect, useRef, useState } from "react";
import { previewPlay, previewStop, previewTimeUpdate } from "../../../../hooks/useVideoHoverPreview";
import { convertedUrl } from "../../../../util/videoPlayback";
import styles from "./styles.module.css";
import { useReleaseOnDetach } from "./useReleaseOnDetach";

type ClipProps = Readonly<{
  src: string;
  /** The clip could not be loaded. */
  onFailed: () => void;
}>;

type GridClipProps = ClipProps &
  Readonly<{
    /** The pointer rests on the tile or it has keyboard focus (1.7.0.12). */
    playing?: boolean;
  }>;

/**
 * A video's clip used as its grid square: mounted with its metadata preloaded and the first frame
 * showing, played for its first three seconds while the pointer is on it, then back to that frame.
 */
export function GridClip({ src, onFailed, playing }: GridClipProps) {
  const ref = useReleaseOnDetach();
  const node = useRef<HTMLVideoElement | null>(null);
  const [canPlay, setCanPlay] = useState(false);

  // Stable, or React would detach the ref on every render and clear the source with it. Never
  // cleared: React detaches refs before it runs effect cleanups.
  const hold = useCallback(
    (element: HTMLVideoElement | null) => {
      if (element !== null) node.current = element;
      ref(element);
    },
    [ref]
  );

  useEffect(() => {
    const element = node.current;
    if (!element) return;
    if (playing) {
      previewPlay(element);
    } else {
      previewStop(element);
    }
  }, [playing]);

  return (
    <video
      ref={hold}
      className={`${styles.pigImg} ${styles.pigThumbnail}${canPlay ? ` ${styles.pigThumbnailLoaded}` : ""}`}
      src={src}
      preload="metadata"
      onCanPlay={() => setCanPlay(true)}
      onTimeUpdate={previewTimeUpdate}
      onEnded={() => previewStop(node.current)}
      onError={onFailed}
      muted
      playsInline
    />
  );
}

type PreviewClipProps = ClipProps &
  Readonly<{
    startSeconds?: number;
  }>;

/**
 * The clip over a still poster while the tile is previewed (#2026): mounted only then, so unmounting
 * it releases the player. It plays from the video's cover until the preview ends, then rests on that
 * frame until the pointer leaves and comes back.
 */
export function PreviewClip({ src, onFailed, startSeconds = 0 }: PreviewClipProps) {
  const ref = useReleaseOnDetach();
  const node = useRef<HTMLVideoElement | null>(null);
  // The original may be a codec the browser cannot decode (HEVC from a phone): the conversion is
  // the server's answer, and the lightbox's own fallback.
  const [converting, setConverting] = useState(false);

  const hold = (element: HTMLVideoElement | null) => {
    node.current = element;
    ref(element);
  };

  // Runs again when the source becomes the conversion, which is a new load.
  useEffect(() => {
    const element = node.current;
    if (!element) return undefined;
    previewPlay(element, startSeconds);
    return () => previewStop(element);
  }, [converting, startSeconds]);

  return (
    <video
      ref={hold}
      className={`${styles.pigImg} ${styles.previewClip}`}
      src={converting ? convertedUrl(src) : src}
      preload="auto"
      onTimeUpdate={previewTimeUpdate}
      onError={() => {
        if (!converting) {
          setConverting(true);
          return;
        }
        onFailed();
      }}
      muted
      loop
      playsInline
      aria-hidden
    />
  );
}
