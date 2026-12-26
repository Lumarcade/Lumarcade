import { Loader } from "@mantine/core";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useMarkPhotosDeletedMutation, useSetFavoritePhotosMutation } from "../../api_client/photos/hooks";
import { currentUser as currentSessionUserId } from "../../api_client/session";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";
import { ErrorState } from "../common/ErrorState";
import classes from "./ReelsFeed.module.css";
import { ReelSlide, shouldPreloadNextVideo } from "./ReelSlide";
import { ReelsCountdownBar, ReelsEmptyState, ReelsModals, useTopBarAutoFade } from "./ReelsOverlays";
import { clearReelsSession, loadReelsSession, saveReelsSession } from "./reelsSession";
import { ReelsTopBar } from "./ReelsTopBar";
import { useAutoAdvanceCountdown } from "./useAutoAdvanceCountdown";
import { useReelsActivity } from "./useReelsActivity";
import { useReelsInteractions } from "./useReelsInteractions";
import { useReelsQueue, type ReelsBatchFetcher, type ReelsOrientation, type ReelsPhoto } from "./useReelsQueue";

const AUTO_ADVANCE_SECONDS = 3;
const DESKTOP_WINDOW = { limit: 32, keepBehind: 10 };
const MOBILE_WINDOW = { limit: 16, keepBehind: 4 };
const PlaybackRateSchema = z.number().min(0.5).max(4).catch(1);

type ReelsFeedProps = Readonly<{
  onBack: () => void;
  fetcher?: ReelsBatchFetcher;
}>;

function useReelsAdvance(activeIndex: number, count: number, suspended: boolean) {
  const pendingAdvanceRef = useRef(false);
  const scrollToIndexRef = useRef<(nextIndex: number) => void>(() => {});
  const handleAdvanceComplete = useCallback(() => {
    const nextIndex = activeIndex + 1;
    pendingAdvanceRef.current = suspended || nextIndex >= count;
    if (!pendingAdvanceRef.current) scrollToIndexRef.current(nextIndex);
  }, [activeIndex, count, suspended]);
  const countdown = useAutoAdvanceCountdown(handleAdvanceComplete, AUTO_ADVANCE_SECONDS, suspended);
  const { cancel } = countdown;
  const cancelCountdown = useCallback(() => {
    pendingAdvanceRef.current = false;
    cancel();
  }, [cancel]);

  useEffect(() => {
    if (pendingAdvanceRef.current) handleAdvanceComplete();
  }, [handleAdvanceComplete]);

  return { countdown, cancelCountdown, handleAdvanceComplete, scrollToIndexRef };
}

export function ReelsFeed({ onBack, fetcher }: ReelsFeedProps) {
  const [queueWindow] = useState(() => (shouldPreloadNextVideo() ? DESKTOP_WINDOW : MOBILE_WINDOW));
  const { data: currentUser } = useCurrentUserSelfDetailsQuery();
  const favoriteMinRating = currentUser?.favorite_min_rating ?? 4;
  const setFavoriteMutation = useSetFavoritePhotosMutation();
  const markDeletedMutation = useMarkPhotosDeletedMutation();
  const [infoPhotoHash, setInfoPhotoHash] = useState<string | null>(null);
  const [albumTarget, setAlbumTarget] = useState<ReelsPhoto | null>(null);
  const [moveTarget, setMoveTarget] = useState<ReelsPhoto | null>(null);
  const [restoredSession] = useState(() => loadReelsSession(Date.now(), currentSessionUserId()));
  const activeUserId = currentUser?.id ?? currentSessionUserId();
  const [orientation, setOrientation] = useState<ReelsOrientation>(() => restoredSession?.orientation ?? "all");
  const [activeIndex, setActiveIndex] = useState(() => restoredSession?.activeIndex ?? 0);
  const [muted, setMuted] = useState(() => restoredSession?.muted ?? true);
  const [playbackRate, setPlaybackRate] = useStoredState(STORAGE_KEYS.reelsPlaybackRate, PlaybackRateSchema, 1);
  const progressByKeyRef = useRef<Map<string, number>>(new Map());

  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const itemsLengthRef = useRef(0);
  const restoredScrollDoneRef = useRef(false);

  const { items, seenIds, isInitialLoading, error, retry, updatePhotoRating, removeItem, trimStart } = useReelsQueue(
    orientation,
    activeIndex,
    fetcher,
    restoredSession
  );
  itemsLengthRef.current = items.length;
  const { suspended, playing } = useReelsActivity(rootRef, items[activeIndex]?.key);
  const anchor = useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    slideRefs.current.length = items.length;
    if (anchor.current) {
      anchor.current.scrollIntoView({ behavior: "instant", block: "start" });
      anchor.current = null;
    }
    if (items.length <= queueWindow.limit) return;
    const drop = activeIndex - queueWindow.keepBehind;
    if (drop <= 0) return;
    anchor.current = slideRefs.current[activeIndex] ?? null;
    for (const entry of items.slice(0, drop)) progressByKeyRef.current.delete(entry.key);
    trimStart(drop);
    setActiveIndex(activeIndex - drop);
  }, [activeIndex, items, trimStart, queueWindow]);
  const topBar = useTopBarAutoFade(isInitialLoading || items.length === 0);

  useEffect(() => {
    if (restoredScrollDoneRef.current) return;
    restoredScrollDoneRef.current = true;
    if (restoredSession && restoredSession.activeIndex > 0 && items.length > restoredSession.activeIndex) {
      slideRefs.current[restoredSession.activeIndex]?.scrollIntoView({ behavior: "auto", block: "start" });
    }
  }, [items.length, restoredSession]);

  useEffect(() => {
    if (currentUser?.id !== undefined && restoredSession && (restoredSession.userId ?? null) !== currentUser.id) {
      progressByKeyRef.current.clear();
      clearReelsSession();
    }
  }, [currentUser?.id, restoredSession]);

  useEffect(() => {
    if (isInitialLoading || items.length === 0) return;
    saveReelsSession({ userId: activeUserId, orientation, items, activeIndex, seenIds: [...seenIds], muted });
  }, [activeUserId, orientation, items, seenIds, isInitialLoading, activeIndex, muted]);

  const { countdown, cancelCountdown, handleAdvanceComplete, scrollToIndexRef } = useReelsAdvance(
    activeIndex,
    items.length,
    suspended
  );
  const interactions = useReelsInteractions({
    rootRef,
    scrollerRef,
    slideRefs,
    activeIndexRef,
    itemsLengthRef,
    itemsCount: items.length,
    setActiveIndex,
    cancelCountdown,
    revealTopBar: topBar.reveal,
    onBack,
  });
  scrollToIndexRef.current = interactions.scrollToIndex;

  const handleTimeChange = useCallback((key: string, currentTime: number, duration: number, ended: boolean) => {
    if (ended || (Number.isFinite(duration) && duration > 0 && currentTime >= duration - 0.5)) {
      progressByKeyRef.current.delete(key);
    } else if (currentTime > 0.25) {
      progressByKeyRef.current.set(key, currentTime);
    }
  }, []);

  const handleToggleFavorite = useCallback(
    (hash: string, currentRating: number) => {
      const nextFavorite = currentRating < favoriteMinRating;
      updatePhotoRating(hash, nextFavorite ? favoriteMinRating : 0);
      setFavoriteMutation.mutate(
        { image_hashes: [hash], favorite: nextFavorite },
        { onError: () => updatePhotoRating(hash, currentRating) }
      );
    },
    [favoriteMinRating, setFavoriteMutation, updatePhotoRating]
  );

  const handleMoveToTrash = useCallback(
    (entryKey: string, hash: string, index: number) => {
      cancelCountdown();
      progressByKeyRef.current.delete(entryKey);
      markDeletedMutation.mutate({ image_hashes: [hash], deleted: true });
      const remaining = itemsLengthRef.current - 1;
      removeItem(entryKey);
      if (remaining <= 0) return;
      const nextIdx = Math.min(index, remaining - 1);
      setActiveIndex(nextIdx);
      requestAnimationFrame(() => slideRefs.current[nextIdx]?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
    [cancelCountdown, markDeletedMutation, removeItem]
  );

  const handleOrientationChange = useCallback(
    (next: ReelsOrientation) => {
      if (next === orientation) return;
      cancelCountdown();
      progressByKeyRef.current.clear();
      clearReelsSession();
      setActiveIndex(0);
      setOrientation(next);
      topBar.reveal();
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    },
    [orientation, cancelCountdown, topBar]
  );

  const handleBack = useCallback(() => {
    cancelCountdown();
    onBack();
  }, [cancelCountdown, onBack]);

  return (
    <div
      ref={rootRef}
      data-testid="reels-root"
      className={classes.root}
      onPointerMove={topBar.reveal}
      onMouseMove={topBar.reveal}
      onTouchStart={interactions.handleTouchStart}
      onTouchEnd={interactions.handleTouchEnd}
    >
      <ReelsTopBar
        visible={topBar.visible}
        orientation={orientation}
        isFullscreen={interactions.isFullscreen}
        canFullscreen={interactions.canFullscreen}
        onBack={handleBack}
        onOrientationChange={handleOrientationChange}
        onToggleFullscreen={interactions.toggleFullscreen}
        onHoverChange={topBar.setHovered}
      />

      {isInitialLoading ? (
        <div className={classes.centerState}>
          <Loader color="white" size="lg" />
        </div>
      ) : error && items.length === 0 ? (
        <div className={classes.centerState}>
          <ErrorState failure={{ onRetry: retry, retrying: isInitialLoading }} />
        </div>
      ) : items.length === 0 ? (
        <ReelsEmptyState orientation={orientation} onShowAll={() => handleOrientationChange("all")} />
      ) : (
        <div
          ref={scrollerRef}
          data-testid="reels-scroller"
          className={classes.scroller}
          onWheel={interactions.handleWheel}
        >
          {items.map((entry, index) => {
            const hash = entry.photo.image_hash || entry.photo.id;
            const rating = entry.photo.rating ?? 0;
            const isFavorite = rating >= favoriteMinRating;
            return (
              <div
                key={entry.key}
                data-active-reel={index === activeIndex ? "" : undefined}
                data-reel-index={index}
                ref={element => {
                  slideRefs.current[index] = element;
                }}
                className={classes.slide}
              >
                {Math.abs(index - activeIndex) <= 1 && (
                  <ReelSlide
                    photo={entry.photo}
                    slot={index === activeIndex ? "active" : "adjacent"}
                    playing={playing}
                    muted={muted}
                    playbackRate={playbackRate}
                    initialTime={progressByKeyRef.current.get(entry.key) ?? 0}
                    isFavorite={isFavorite}
                    preloadNext={queueWindow === DESKTOP_WINDOW && index === activeIndex + 1}
                    countdownActive={countdown.remaining !== null}
                    onMutedChange={setMuted}
                    onPlaybackRateChange={nextRate => setPlaybackRate(() => nextRate)}
                    onTimeChange={(time, duration, ended) => handleTimeChange(entry.key, time, duration, ended)}
                    onToggleFavorite={() => handleToggleFavorite(hash, rating)}
                    onOpenInfo={() => setInfoPhotoHash(hash)}
                    onAddToAlbum={() => setAlbumTarget(entry.photo)}
                    onMoveFolder={() => setMoveTarget(entry.photo)}
                    onMoveToTrash={() => handleMoveToTrash(entry.key, hash, index)}
                    onEnded={() => {
                      progressByKeyRef.current.delete(entry.key);
                      countdown.start();
                    }}
                    onPlay={cancelCountdown}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      <ReelsCountdownBar
        remaining={countdown.remaining}
        onRetry={error && items.length > 0 && activeIndex === items.length - 1 ? retry : undefined}
        onPlayNow={() => {
          cancelCountdown();
          handleAdvanceComplete();
        }}
        onCancel={cancelCountdown}
      />

      <ReelsModals
        infoPhotoHash={infoPhotoHash}
        onCloseInfo={() => setInfoPhotoHash(null)}
        albumTarget={albumTarget}
        onCloseAlbum={() => setAlbumTarget(null)}
        moveTarget={moveTarget}
        onCloseMove={() => setMoveTarget(null)}
      />
    </div>
  );
}
