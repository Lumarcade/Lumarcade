import { Center, Loader, Stack, Text } from "@mantine/core";
import React, { memo, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccessToken } from "../../api_client/auth/hooks";
import { useMediaDiagnosticsQuery } from "../../api_client/media";
import { probeMedia } from "../../api_client/media/mediaUrl";
import { copyText } from "../../util/util";
import type { FaceSpot } from "./lightbox.types";
import { useAutoplay } from "./useAutoplay";
import { useReelsPlayerSync } from "./useReelsPlayerSync";
import { useSeekShortcut } from "./useSeekShortcut";
import { useVideoPlaybackState } from "./useVideoPlayback";
import { useVideoStart } from "./useVideoStart";
import { VideoErrorView } from "./VideoErrorView";
import { VideoFaceSpot } from "./VideoFaceSpot";
import type { DiagnosticFact, VideoErrorKind } from "./videoFailure";
import { classifyVideoFailure, factToText, formatSeekDistance, REMEDY_KEYS, VIDEO_ERROR_TITLES } from "./videoFailure";
import { shownError } from "./videoPlayback";
import classes from "./VideoPlayer.module.css";
import type { VideoStart } from "./videoStart";
import { VideoStartNote } from "./VideoStartNote";

type VideoPlayerProps = {
  url: string;
  /**
   * Where to get this video converted, for when the browser turns out not to
   * decode the original after all: a file served whole that still will not
   * play. Tried once, before any error is shown.
   */
  fallbackUrl?: string;
  posterUrl?: string;
  height: string;
  /**
   * With `height` "auto": the video keeps its own shape, as large as the
   * width and this height allow, instead of filling a fixed box.
   */
  maxHeight?: string;
  controls: boolean;
  playing: boolean;
  mediaHash?: string;
  muted?: boolean;
  onMutedChange?: (muted: boolean) => void;
  playbackRate?: number;
  onPlaybackRateChange?: (rate: number) => void;
  initialTime?: number;
  onTimeChange?: (currentTime: number, duration: number, ended: boolean) => void;
  onPlaying?: () => void;
  onEnded?: () => void;
  onUnplayable?: () => void;
  /**
   * Whether the server can convert this clip at all. A motion photo's clip is
   * always served as it is, so advising a conversion setting would not help.
   */
  convertible?: boolean;
  /** Start at a face's moment instead of 0:00 (#2762); a note says so. */
  start?: VideoStart;
  face?: FaceSpot;
};

function LoadingCover({ posterUrl, converting }: Readonly<{ posterUrl?: string; converting: boolean }>) {
  const { t } = useTranslation();
  return (
    <Center
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 1,
        backgroundImage: posterUrl ? `url(${posterUrl})` : undefined,
        backgroundSize: "contain",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        borderRadius: "8px",
      }}
    >
      <Stack align="center" gap="sm">
        <Loader color="white" size="lg" />
        {converting && (
          <Text
            size="sm"
            c="white"
            ta="center"
            style={{ background: "var(--app-scrim-black-65)", borderRadius: 8, padding: "4px 12px" }}
          >
            {t("lightbox.video.converting")}
          </Text>
        )}
      </Stack>
    </Center>
  );
}

/**
 * Native HTML5 video player with loading, error, and retry states.
 * Uses the browser's built-in streaming support so transcoded video
 * from the backend (StreamingHttpResponse) plays without buffering
 * the entire file first.
 *
 * On failure it works out *why* before saying anything. Originals are served by
 * the web server straight from the library, and that process runs as a far less
 * privileged user than the scanner, so the single most common reason a video
 * will not play is that the file cannot be read at all -- nothing to do with
 * the video. Reporting every failure as "unsupported or unavailable" is what
 * made issue #714 unsolvable from a bug report for years.
 */
export const VideoPlayer = memo(function VideoPlayer({
  url,
  fallbackUrl,
  posterUrl,
  height,
  maxHeight,
  controls,
  playing,
  mediaHash,
  muted,
  onMutedChange,
  playbackRate,
  onPlaybackRateChange,
  initialTime,
  onTimeChange,
  onPlaying,
  onEnded,
  onUnplayable,
  convertible = true,
  start,
  face,
}: VideoPlayerProps) {
  const { t } = useTranslation();
  const { data: auth } = useAccessToken();
  const isAdmin = !!auth?.access?.is_admin;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playback, dispatch] = useVideoPlaybackState(url);
  const [copied, setCopied] = useState(false);
  const usingFallback = playback.source === "conversion";
  const src = usingFallback && fallbackUrl ? fallbackUrl : url;
  const videoKey = `${url}|${src}-${playback.attempt}`;
  const videoStart = useVideoStart(videoRef, start, src);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekHint = useSeekShortcut(videoRef, url);
  const playerSync = useReelsPlayerSync({
    videoRef,
    src,
    hasFaceStart: start !== undefined,
    muted,
    playbackRate,
    initialTime,
    onMutedChange,
    onPlaybackRateChange,
    onTimeChange,
  });

  const shown = shownError(playback);
  const errorKind = shown?.kind ?? null;
  const errorStatus = shown?.status ?? null;
  const hasError = shown !== null;
  const probing = playback.phase === "probing";
  const loading = playback.phase === "loading" || (probing && playback.quiet);
  const ready = playback.phase === "ready";
  // Only the permission case has anything to diagnose, and only an administrator
  // may see it: the answer is made of absolute paths, ownership and mode bits,
  // which are no use to someone who cannot act on them.
  const { data: diagnostics } = useMediaDiagnosticsQuery(mediaHash, errorKind === "permission" && isAdmin);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    []
  );

  // The probe asks the server why the element failed. An answer for a video or an attempt no
  // longer shown is dropped: the cleanup runs as soon as either changes.
  const hasConversion = !!fallbackUrl;
  useEffect(() => {
    if (!probing) return;
    let current = true;
    const probe = async () => {
      let kind: VideoErrorKind;
      let status: number | null = null;
      try {
        // HEAD, not GET: the status is all we need, and a GET would re-download
        // the whole file in the one case where it did arrive intact.
        const answer = await probeMedia(src);
        status = answer.status;
        kind = classifyVideoFailure(answer.status, answer.mediaError);
      } catch {
        // The probe itself could not complete; fall back to the old wording
        // rather than inventing a cause.
        kind = "unknown";
      }
      if (current) dispatch({ type: "probed", kind, status, hasConversion });
    };
    void probe();
    return () => {
      current = false;
    };
  }, [probing, src, hasConversion, dispatch]);

  // A slideshow moves on from a video that cannot play, as it never ends.
  const reportUnplayable = useEffectEvent(() => onUnplayable?.());
  const failed = playback.phase === "failed";
  useEffect(() => {
    if (failed) reportUnplayable();
  }, [failed]);
  useAutoplay(videoRef, playing, ready, onUnplayable);

  const handleCanPlay = useCallback(() => {
    playerSync.restoreInitialTime();
    playerSync.applyPlaybackRate();
    dispatch({ type: "canPlay" });
  }, [dispatch, playerSync]);
  const handleLoadedMetadata = useCallback(() => {
    videoStart.onLoadedMetadata();
    playerSync.restoreInitialTime();
    playerSync.applyPlaybackRate();
  }, [videoStart, playerSync]);
  const handlePlay = useCallback(() => playerSync.applyPlaybackRate(), [playerSync]);
  const handlePlaying = useCallback(() => {
    playerSync.applyPlaybackRate();
    onPlaying?.();
  }, [playerSync, onPlaying]);
  const handleError = useCallback(() => dispatch({ type: "error", hasConversion }), [dispatch, hasConversion]);
  const handleRetry = useCallback(() => dispatch({ type: "retry" }), [dispatch]);

  const errorTitle = () => t(VIDEO_ERROR_TITLES[errorKind ?? "unknown"]);

  const errorBody = () => {
    switch (errorKind) {
      case "permission":
        return isAdmin ? t("lightbox.videoerror.permissionadmin") : t("lightbox.videoerror.permissionuser");
      case "driveaway":
      case "anotherdrive":
      case "missing":
        return t(`lightbox.videoerror.${errorKind}`);
      case "format":
        // Nothing converts this clip for this viewer: a motion photo's clip is
        // served as it is, and a visitor without an account always gets the
        // original (any ?transcode=1 is ignored), so neither the setting nor
        // "the conversion failed" applies.
        if (!convertible || !auth?.access) return t("lightbox.videoerror.formatnoconversion");
        return t(`lightbox.videoerror.${src.includes("transcode=1") ? "formatconverted" : "formatconvert"}`);
      case "server":
        return t("lightbox.videoerror.server", { status: errorStatus ?? "" });
      case "session":
        return t("lightbox.videoerror.session");
      case "unknown":
      case null:
        return t("lightbox.videoerror.unknown");
    }
  };

  const diagnosticFacts = (): DiagnosticFact[] => {
    if (!diagnostics) return [];
    const { blocking, webserver, mount, remedies } = diagnostics;
    const facts: DiagnosticFact[] = [];
    if (blocking) {
      facts.push({
        label:
          blocking.kind === "directory"
            ? t("lightbox.videoerror.blockeddirectory")
            : t("lightbox.videoerror.blockedfile"),
        code: blocking.path,
        suffix: blocking.mode
          ? t("lightbox.videoerror.modeandowner", {
              mode: blocking.mode,
              uid: blocking.uid,
              gid: blocking.gid,
            })
          : undefined,
      });
    }
    if (webserver) {
      facts.push({ label: t("lightbox.videoerror.webserverids", { uid: webserver.uid, gid: webserver.gid }) });
    }
    if (mount) {
      facts.push({ label: t("lightbox.videoerror.filesystem", { type: mount.type, point: mount.point }) });
    }
    remedies
      .map(remedy => REMEDY_KEYS[remedy])
      .filter(key => key !== undefined)
      .forEach(key => facts.push({ label: t(key) }));
    return facts;
  };

  /** The whole diagnosis as plain text, ready to paste into a terminal or an
   * issue. Everything here is meant to leave the browser -- a path to chmod, a
   * mount to re-mount, a report to hand to whoever administers the server -- so
   * re-typing it off the screen would defeat the point of collecting it. */
  const buildReport = () => {
    const facts = diagnosticFacts();
    return [
      t("lightbox.videoerror.copyheading"),
      "",
      errorTitle(),
      errorBody(),
      "",
      // The request that actually failed, which after a fallback is the conversion.
      src,
      ...(facts.length ? ["", `${t("lightbox.videoerror.diagnosticstitle")}:`, ...facts.map(factToText)] : []),
    ].join("\n");
  };

  // "Copied" only once the report is on the clipboard.
  const handleCopy = () =>
    void copyText(buildReport()).then(copied => {
      setCopied(copied);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1200);
    });

  if (hasError) {
    const color = errorKind === "driveaway" || errorKind === "anotherdrive" ? "orange" : "red";
    return (
      <VideoErrorView
        posterUrl={posterUrl}
        height={height}
        color={color}
        title={errorTitle()}
        body={errorBody()}
        probing={probing}
        copied={copied}
        facts={diagnosticFacts()}
        onRetry={handleRetry}
        onCopy={handleCopy}
      />
    );
  }

  return (
    <div style={{ position: "relative", width: "100%", height }}>
      {loading && <LoadingCover posterUrl={posterUrl} converting={src.includes("transcode=1")} />}
      {face && <VideoFaceSpot key={`face|${videoKey}`} videoRef={videoRef} face={face} posterUrl={posterUrl} />}
      {seekHint !== null && (
        <Center style={{ position: "absolute", inset: 0, zIndex: 2, pointerEvents: "none" }}>
          <Text
            size="xl"
            fw={600}
            c="white"
            style={{ background: "var(--app-scrim-black-65)", borderRadius: 8, padding: "8px 16px" }}
          >
            {seekHint === "unavailable" ? t("lightbox.video.seekunavailable") : formatSeekDistance(seekHint.seconds)}
          </Text>
        </Center>
      )}
      <VideoStartNote notice={videoStart.notice} onPlayFromStart={videoStart.playFromStart} />
      <video
        ref={videoRef}
        key={videoKey}
        src={src}
        poster={posterUrl}
        controls={controls}
        autoPlay={playing}
        muted={muted}
        onCanPlay={handleCanPlay}
        onLoadedMetadata={handleLoadedMetadata}
        onPlay={handlePlay}
        onPlaying={handlePlaying}
        onRateChange={playerSync.onRateChange}
        onVolumeChange={playerSync.onVolumeChange}
        onTimeUpdate={playerSync.onTimeUpdate}
        onError={handleError}
        onEnded={onEnded}
        crossOrigin="use-credentials"
        controlsList="nodownload"
        playsInline
        className={classes.video}
        style={{
          // At its own shape ("auto"), the element is as wide as the picture,
          // so a portrait clip's control bar is not stretched across the page.
          width: height === "auto" ? "auto" : "100%",
          height,
          maxHeight,
        }}
      />
    </div>
  );
});
