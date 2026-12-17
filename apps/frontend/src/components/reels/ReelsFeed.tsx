import { Media } from "@librephotos/api-client";
import { Button, Drawer, Loader, Text } from "@mantine/core";
import { IconVideo } from "@tabler/icons-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useMarkPhotosDeletedMutation, useSetFavoritePhotosMutation } from "../../api_client/photos/hooks";
import { currentUser as currentSessionUserId } from "../../api_client/session";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";
import { ErrorState } from "../common/ErrorState";
import { Sidebar } from "../lightbox/Sidebar";
import { AlbumEditModal } from "../modals/AlbumEdit/AlbumEditModal";
import { MovePhotosModal } from "../movephotos/MovePhotosModal";
import classes from "./ReelsFeed.module.css";
import { ReelSlide, type ReelSlot } from "./ReelSlide";
import { clearReelsSession, loadReelsSession, saveReelsSession } from "./reelsSession";
import { ReelsTopBar } from "./ReelsTopBar";
import { useAutoAdvanceCountdown } from "./useAutoAdvanceCountdown";
import { useReelsQueue, type ReelsBatchFetcher, type ReelsOrientation, type ReelsPhoto } from "./useReelsQueue";

const WHEEL_THRESHOLD_PX = 24;
const WHEEL_COOLDOWN_MS = 380;
const TOP_BAR_IDLE_MS = 3000;
const AUTO_ADVANCE_SECONDS = 3;
const PlaybackRateSchema = z.number().min(0.5).max(4).catch(1);

type ReelsFeedProps = {
  onBack: () => void;
  fetcher?: ReelsBatchFetcher;
};

function slotFor(index: number, activeIndex: number): ReelSlot {
  const distance = Math.abs(index - activeIndex);
  if (distance === 0) return "active";
  if (distance === 1) return "adjacent";
  return "far";
}

function useTopBarAutoFade(alwaysVisible: boolean) {
  const [visible, setVisible] = useState(true);
  const hoveredRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleHide = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (hoveredRef.current || alwaysVisible) return;
    timerRef.current = setTimeout(() => {
      if (!hoveredRef.current) setVisible(false);
    }, TOP_BAR_IDLE_MS);
  }, [alwaysVisible]);

  const reveal = useCallback(() => {
    setVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  const setHovered = useCallback(
    (hovered: boolean) => {
      hoveredRef.current = hovered;
      if (hovered) {
        setVisible(true);
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      } else {
        scheduleHide();
      }
    },
    [scheduleHide]
  );

  useEffect(() => {
    if (alwaysVisible) {
      setVisible(true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }
    scheduleHide();
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [alwaysVisible, scheduleHide]);

  return { visible: visible || alwaysVisible, reveal, setHovered };
}

function ReelsEmptyState({ orientation, onShowAll }: { orientation: ReelsOrientation; onShowAll: () => void }) {
  const { t } = useTranslation();
  return (
    <div className={classes.centerState}>
      <IconVideo size={40} opacity={0.65} />
      <Text size="sm" c="gray.3">
        {orientation === "all" ? t("reels.empty.all") : t("reels.empty.filtered")}
      </Text>
      {orientation !== "all" && (
        <Button variant="white" color="dark" size="xs" radius="xl" onClick={onShowAll}>
          {t("reels.empty.showAll")}
        </Button>
      )}
    </div>
  );
}

export function ReelsFeed({ onBack, fetcher }: ReelsFeedProps) {
  const { t } = useTranslation();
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

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const itemsLengthRef = useRef(0);
  const pendingAdvanceRef = useRef(false);
  const lastWheelAtRef = useRef(0);
  const restoredScrollDoneRef = useRef(false);

  const queue = useReelsQueue(orientation, activeIndex, fetcher, restoredSession);
  itemsLengthRef.current = queue.items.length;
  const anchor = useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    if (anchor.current) {
      anchor.current.scrollIntoView({ behavior: "instant", block: "start" });
      anchor.current = null;
    }
    if (queue.items.length <= 88 || activeIndex < 48) return;
    anchor.current = slideRefs.current[activeIndex] ?? null;
    for (const entry of queue.items.slice(0, 48)) progressByKeyRef.current.delete(entry.key);
    queue.trimStart(48);
    setActiveIndex(activeIndex - 48);
  }, [activeIndex, queue.items]);
  const topBar = useTopBarAutoFade(queue.isInitialLoading || queue.items.length === 0);

  useEffect(() => {
    if (restoredScrollDoneRef.current) return;
    if (!restoredSession || restoredSession.activeIndex <= 0) {
      restoredScrollDoneRef.current = true;
      return;
    }
    if (queue.items.length > restoredSession.activeIndex) {
      restoredScrollDoneRef.current = true;
      slideRefs.current[restoredSession.activeIndex]?.scrollIntoView({ behavior: "auto", block: "start" });
    }
  }, [queue.items.length, restoredSession]);

  useEffect(() => {
    if (currentUser?.id !== undefined && restoredSession && (restoredSession.userId ?? null) !== currentUser.id) {
      progressByKeyRef.current.clear();
      clearReelsSession();
    }
  }, [currentUser?.id, restoredSession]);

  useEffect(() => {
    if (queue.isInitialLoading || queue.items.length === 0) return;
    saveReelsSession({
      userId: activeUserId,
      orientation,
      items: queue.items,
      activeIndex,
      seenIds: [...queue.seenIds],
      muted,
    });
  }, [activeUserId, orientation, queue.items, queue.seenIds, queue.isInitialLoading, activeIndex, muted]);

  const scrollToIndex = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(nextIndex, itemsLengthRef.current - 1));
    if (clamped < 0) return;
    setActiveIndex(clamped);
    slideRefs.current[clamped]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleAdvanceComplete = useCallback(() => {
    const nextIndex = activeIndexRef.current + 1;
    if (nextIndex < itemsLengthRef.current) {
      pendingAdvanceRef.current = false;
      scrollToIndex(nextIndex);
    } else {
      pendingAdvanceRef.current = true;
    }
  }, [scrollToIndex]);

  const countdown = useAutoAdvanceCountdown(handleAdvanceComplete, AUTO_ADVANCE_SECONDS);

  const handleTimeChange = useCallback((key: string, currentTime: number, duration: number, ended: boolean) => {
    if (ended || (Number.isFinite(duration) && duration > 0 && currentTime >= duration - 0.5)) {
      progressByKeyRef.current.delete(key);
    } else if (currentTime > 0.25) {
      progressByKeyRef.current.set(key, currentTime);
    }
  }, []);

  const handleToggleFavorite = useCallback(
    (hash: string, currentRating: number) => {
      const wasFavorite = currentRating >= favoriteMinRating;
      const nextFavorite = !wasFavorite;
      const optimisticRating = nextFavorite ? favoriteMinRating : 0;
      queue.updatePhotoRating(hash, optimisticRating);
      setFavoriteMutation.mutate(
        { image_hashes: [hash], favorite: nextFavorite },
        {
          onError: () => {
            queue.updatePhotoRating(hash, currentRating);
          },
        }
      );
    },
    [favoriteMinRating, queue, setFavoriteMutation]
  );

  const cancelCountdown = useCallback(() => {
    pendingAdvanceRef.current = false;
    countdown.cancel();
  }, [countdown]);

  const handleMoveToTrash = useCallback(
    (entryKey: string, hash: string, index: number) => {
      cancelCountdown();
      progressByKeyRef.current.delete(entryKey);
      markDeletedMutation.mutate({ image_hashes: [hash], deleted: true });
      const remaining = itemsLengthRef.current - 1;
      queue.removeItem(entryKey);
      if (remaining > 0) {
        const nextIdx = Math.min(index, remaining - 1);
        setActiveIndex(nextIdx);
        requestAnimationFrame(() => {
          slideRefs.current[nextIdx]?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    },
    [cancelCountdown, markDeletedMutation, queue]
  );

  useEffect(() => {
    if (!pendingAdvanceRef.current) return;
    const nextIndex = activeIndexRef.current + 1;
    if (nextIndex < queue.items.length) {
      pendingAdvanceRef.current = false;
      scrollToIndex(nextIndex);
    }
  }, [queue.items.length, scrollToIndex]);

  const handleOrientationChange = useCallback(
    (next: ReelsOrientation) => {
      if (next === orientation) return;
      cancelCountdown();
      clearReelsSession();
      setActiveIndex(0);
      setOrientation(next);
      topBar.reveal();
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    },
    [orientation, cancelCountdown, topBar]
  );

  const handlePlayNow = useCallback(() => {
    cancelCountdown();
    handleAdvanceComplete();
  }, [cancelCountdown, handleAdvanceComplete]);

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (Math.abs(event.deltaY) < WHEEL_THRESHOLD_PX) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelAtRef.current < WHEEL_COOLDOWN_MS) return;
      const nextIndex = activeIndexRef.current + (event.deltaY > 0 ? 1 : -1);
      if (nextIndex < 0 || nextIndex >= itemsLengthRef.current) return;
      lastWheelAtRef.current = now;
      cancelCountdown();
      scrollToIndex(nextIndex);
    },
    [cancelCountdown, scrollToIndex]
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof IntersectionObserver === "undefined" || queue.items.length === 0) return undefined;
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
          if (!(entry.target instanceof HTMLElement)) continue;
          const raw = entry.target.dataset.reelIndex;
          const idx = raw === undefined ? -1 : Number(raw);
          if (idx >= 0 && idx !== activeIndexRef.current) {
            cancelCountdown();
            setActiveIndex(idx);
          }
        }
      },
      { root: scroller, threshold: 0.6 }
    );
    for (const node of slideRefs.current) {
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [queue.items.length, cancelCountdown]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        cancelCountdown();
        topBar.reveal();
        if (activeIndexRef.current + 1 < itemsLengthRef.current) scrollToIndex(activeIndexRef.current + 1);
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        cancelCountdown();
        topBar.reveal();
        if (activeIndexRef.current > 0) scrollToIndex(activeIndexRef.current - 1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelCountdown();
        onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelCountdown, scrollToIndex, onBack, topBar]);

  return (
    <div
      data-testid="reels-root"
      className={classes.root}
      onPointerMove={topBar.reveal}
      onMouseMove={topBar.reveal}
      onTouchStart={topBar.reveal}
    >
      <ReelsTopBar
        visible={topBar.visible}
        orientation={orientation}
        onBack={() => {
          cancelCountdown();
          onBack();
        }}
        onOrientationChange={handleOrientationChange}
        onHoverChange={topBar.setHovered}
      />

      {queue.isInitialLoading ? (
        <div className={classes.centerState}>
          <Loader color="white" size="lg" />
        </div>
      ) : queue.error && queue.items.length === 0 ? (
        <div className={classes.centerState}>
          <ErrorState failure={{ onRetry: queue.retry, retrying: queue.isInitialLoading }} />
        </div>
      ) : queue.items.length === 0 ? (
        <ReelsEmptyState orientation={orientation} onShowAll={() => handleOrientationChange("all")} />
      ) : (
        <div ref={scrollerRef} data-testid="reels-scroller" className={classes.scroller} onWheel={handleWheel}>
          {queue.items.map((entry, index) => {
            const hash = entry.photo.image_hash || entry.photo.id;
            const rating = entry.photo.rating ?? 0;
            const isFavorite = rating >= favoriteMinRating;
            return (
              <div
                key={entry.key}
                data-reel-index={index}
                ref={element => {
                  slideRefs.current[index] = element;
                }}
                className={classes.slide}
              >
                {Math.abs(index - activeIndex) <= 7 && <ReelSlide
                  photo={entry.photo}
                  slot={slotFor(index, activeIndex)}
                  muted={muted}
                  playbackRate={playbackRate}
                  initialTime={progressByKeyRef.current.get(entry.key) ?? 0}
                  isFavorite={isFavorite}
                  preloadNext={index === activeIndex + 1}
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
                />}
              </div>
            );
          })}
        </div>
      )}

      {countdown.remaining !== null && (
        <div className={classes.countdownBar} role="status" aria-live="polite">
          <span className={classes.countdownText}>{t("reels.countdown", { seconds: countdown.remaining })}</span>
          <Button size="compact-xs" radius="xl" variant="white" color="dark" onClick={handlePlayNow}>
            {t("reels.playNow")}
          </Button>
          <Button size="compact-xs" radius="xl" variant="subtle" color="gray.2" onClick={cancelCountdown}>
            {t("reels.cancel")}
          </Button>
        </div>
      )}

      <Drawer
        opened={infoPhotoHash !== null}
        onClose={() => setInfoPhotoHash(null)}
        position="right"
        size="md"
        withCloseButton={false}
        padding={0}
        withinPortal
      >
        {infoPhotoHash && (
          <Sidebar
            id={infoPhotoHash}
            isPublic={false}
            closeSidepanel={() => setInfoPhotoHash(null)}
            setFaceLocation={() => {}}
          />
        )}
      </Drawer>

      {albumTarget && (
        <AlbumEditModal
          isOpen
          onRequestClose={() => setAlbumTarget(null)}
          selection={{
            kind: "some",
            items: [
              {
                id: albumTarget.id,
                image_hash: albumTarget.image_hash || albumTarget.id,
                type: Media.VIDEO,
              },
            ],
          }}
        />
      )}

      {moveTarget && (
        <MovePhotosModal
          opened
          onClose={() => setMoveTarget(null)}
          selection={{
            image_hashes: [moveTarget.image_hash || moveTarget.id],
          }}
          onDone={() => setMoveTarget(null)}
        />
      )}
    </div>
  );
}
