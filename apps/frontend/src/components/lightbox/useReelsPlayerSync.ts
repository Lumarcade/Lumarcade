import type React from "react";
import { useCallback, useEffect, useRef } from "react";

type Options = {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  src: string;
  hasFaceStart: boolean;
  muted?: boolean;
  playbackRate?: number;
  initialTime?: number;
  onMutedChange?: (muted: boolean) => void;
  onPlaybackRateChange?: (rate: number) => void;
  onTimeChange?: (currentTime: number, duration: number, ended: boolean) => void;
};

export function releaseVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return;
  video.pause();
  video.removeAttribute("src");
  if ("srcObject" in video) {
    video.srcObject = null;
  }
  try {
    video.load();
  } catch {
    // Ignore partial test DOM environments that do not implement load()
  }
}

/** Keeps playbackRate, muted state, initial resume timestamp, and time updates synced on `<video>`. */
export function useReelsPlayerSync({
  videoRef,
  src,
  hasFaceStart,
  muted,
  playbackRate,
  initialTime,
  onMutedChange,
  onPlaybackRateChange,
  onTimeChange,
}: Options) {
  const lastSrcRef = useRef(src);
  const initialTargetRef = useRef(initialTime ?? 0);
  const restoredInitialTimeRef = useRef(false);
  if (lastSrcRef.current !== src) {
    lastSrcRef.current = src;
    initialTargetRef.current = initialTime ?? 0;
    restoredInitialTimeRef.current = false;
  }
  const targetTime = initialTargetRef.current;
  const needsInitialRestoreRef = useRef(false);
  needsInitialRestoreRef.current = !hasFaceStart && targetTime > 0 && !restoredInitialTimeRef.current;
  const onTimeChangeRef = useRef(onTimeChange);
  onTimeChangeRef.current = onTimeChange;
  const onMutedChangeRef = useRef(onMutedChange);
  onMutedChangeRef.current = onMutedChange;
  const onPlaybackRateChangeRef = useRef(onPlaybackRateChange);
  onPlaybackRateChangeRef.current = onPlaybackRateChange;

  const applyPlaybackRate = useCallback(() => {
    const video = videoRef.current;
    if (!video || playbackRate === undefined) return;
    if (video.defaultPlaybackRate !== playbackRate) {
      video.defaultPlaybackRate = playbackRate;
    }
    if (Math.abs(video.playbackRate - playbackRate) > 0.01) {
      video.playbackRate = playbackRate;
    }
  }, [videoRef, playbackRate]);

  useEffect(() => {
    applyPlaybackRate();
  }, [applyPlaybackRate, src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || muted === undefined) return;
    if (video.muted !== muted) {
      video.muted = muted;
    }
  }, [videoRef, muted, src]);

  useEffect(() => {
    const video = videoRef.current;
    const activeSrc = src;
    return () => {
      if (!video) return;
      if (!needsInitialRestoreRef.current && onTimeChangeRef.current) {
        onTimeChangeRef.current(video.currentTime, video.duration, video.ended);
      }
      const nextAttr = video.isConnected ? video.getAttribute("src") : null;
      releaseVideoElement(video);
      if (nextAttr && nextAttr !== activeSrc) {
        video.setAttribute("src", nextAttr);
        try {
          video.load();
        } catch {
          // Ignore partial test DOM environments
        }
      }
    };
  }, [videoRef, src]);

  const restoreInitialTime = useCallback(() => {
    if (restoredInitialTimeRef.current || hasFaceStart) {
      return;
    }
    const target = initialTargetRef.current;
    if (target <= 0) {
      restoredInitialTimeRef.current = true;
      needsInitialRestoreRef.current = false;
      return;
    }
    const video = videoRef.current;
    if (!video || video.readyState < 1) return;
    if (Number.isFinite(video.duration) && video.duration > 0 && target >= video.duration - 0.5) {
      restoredInitialTimeRef.current = true;
      needsInitialRestoreRef.current = false;
      return;
    }
    try {
      video.currentTime = target;
    } catch {
      // Ignore seek errors on unseekable streams
    }
    restoredInitialTimeRef.current = true;
    needsInitialRestoreRef.current = false;
  }, [videoRef, hasFaceStart]);

  const onRateChange = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 1) return;
    if (playbackRate !== undefined && Math.abs(video.playbackRate - playbackRate) <= 0.01) {
      return;
    }
    onPlaybackRateChangeRef.current?.(video.playbackRate);
  }, [videoRef, playbackRate]);

  const onVolumeChange = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    onMutedChangeRef.current?.(video.muted);
  }, [videoRef]);

  const onTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video || needsInitialRestoreRef.current) return;
    onTimeChangeRef.current?.(video.currentTime, video.duration, video.ended);
  }, [videoRef]);

  return { applyPlaybackRate, restoreInitialTime, onRateChange, onVolumeChange, onTimeUpdate };
}
