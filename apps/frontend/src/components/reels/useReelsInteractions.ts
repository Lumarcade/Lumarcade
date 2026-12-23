import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";

const WHEEL_THRESHOLD_PX = 24;
const WHEEL_COOLDOWN_MS = 380;

export function supportsContainerFullscreen(el?: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /iPhone|iPod/i.test(navigator.userAgent)) {
    return false;
  }
  if (document.fullscreenEnabled === false) return false;
  const target = el ?? document.documentElement;
  return typeof target?.requestFullscreen === "function";
}

type UseReelsInteractionsOptions = Readonly<{
  rootRef: React.RefObject<HTMLDivElement | null>;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  slideRefs: React.RefObject<Array<HTMLDivElement | null>>;
  activeIndexRef: React.RefObject<number>;
  itemsLengthRef: React.RefObject<number>;
  itemsCount: number;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  cancelCountdown: () => void;
  revealTopBar: () => void;
  onBack: () => void;
}>;

export function useReelsInteractions({
  rootRef,
  scrollerRef,
  slideRefs,
  activeIndexRef,
  itemsLengthRef,
  itemsCount,
  setActiveIndex,
  cancelCountdown,
  revealTopBar,
  onBack,
}: UseReelsInteractionsOptions) {
  const lastWheelAtRef = useRef(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(() => supportsContainerFullscreen());

  useEffect(() => {
    setCanFullscreen(supportsContainerFullscreen(rootRef.current));
    const onFullscreenChange = () => {
      const fsEl = document.fullscreenElement;
      setIsFullscreen(Boolean(fsEl && rootRef.current?.contains(fsEl)));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [rootRef]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void rootRef.current?.requestFullscreen?.().catch(() => {});
    }
  }, [rootRef]);

  const scrollToIndex = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(nextIndex, itemsLengthRef.current - 1));
      if (clamped < 0) return;
      const fsEl = document.fullscreenElement;
      const upgradingVideoFs = Boolean(
        fsEl && rootRef.current && fsEl !== rootRef.current && rootRef.current.contains(fsEl)
      );
      if (upgradingVideoFs) {
        void rootRef.current?.requestFullscreen?.().catch(() => {});
      }
      setActiveIndex(clamped);
      slideRefs.current[clamped]?.scrollIntoView({ behavior: upgradingVideoFs ? "instant" : "smooth", block: "start" });
    },
    [itemsLengthRef, rootRef, setActiveIndex, slideRefs]
  );

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.ctrlKey) return;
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
    [activeIndexRef, cancelCountdown, itemsLengthRef, scrollToIndex]
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof IntersectionObserver === "undefined" || itemsCount === 0) return undefined;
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
  }, [activeIndexRef, cancelCountdown, itemsCount, scrollerRef, setActiveIndex, slideRefs]);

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
        revealTopBar();
        if (activeIndexRef.current + 1 < itemsLengthRef.current) scrollToIndex(activeIndexRef.current + 1);
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        cancelCountdown();
        revealTopBar();
        if (activeIndexRef.current > 0) scrollToIndex(activeIndexRef.current - 1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelCountdown();
        onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndexRef, cancelCountdown, itemsLengthRef, onBack, revealTopBar, scrollToIndex]);

  const handleTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      revealTopBar();
      const firstTouch = event.touches[0];
      if (event.touches.length === 1 && firstTouch) {
        touchStartRef.current = { x: firstTouch.clientX, y: firstTouch.clientY };
      } else {
        touchStartRef.current = null;
      }
    },
    [revealTopBar]
  );

  const handleTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const fsEl = document.fullscreenElement;
      const inVideoFullscreen = Boolean(
        fsEl && rootRef.current && fsEl !== rootRef.current && rootRef.current.contains(fsEl)
      );
      const isViewportZoomed = (window.visualViewport?.scale ?? 1) > 1.05;
      if (!inVideoFullscreen && !isViewportZoomed) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dy) < 48 || Math.abs(dy) <= Math.abs(dx) * 1.2) return;
      const nextIndex = activeIndexRef.current + (dy < 0 ? 1 : -1);
      if (nextIndex < 0 || nextIndex >= itemsLengthRef.current) return;
      cancelCountdown();
      scrollToIndex(nextIndex);
    },
    [activeIndexRef, cancelCountdown, itemsLengthRef, rootRef, scrollToIndex]
  );

  return {
    canFullscreen,
    isFullscreen,
    toggleFullscreen,
    scrollToIndex,
    handleWheel,
    handleTouchStart,
    handleTouchEnd,
  };
}
