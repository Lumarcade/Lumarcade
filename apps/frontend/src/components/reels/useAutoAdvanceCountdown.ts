import { useCallback, useLayoutEffect, useRef, useState } from "react";

const DEFAULT_COUNTDOWN_SECONDS = 3;

export type AutoAdvanceCountdown = {
  /** Seconds left until auto-advance, or null when idle. */
  remaining: number | null;
  /** Start (or restart) the countdown from `seconds`. */
  start: () => void;
  /** Cancel any running countdown without advancing. */
  cancel: () => void;
};

/**
 * Counts down `seconds` (default 3) in 1-second steps and invokes `onComplete`
 * once when the countdown reaches 0.
 */
export function useAutoAdvanceCountdown(
  onComplete: () => void,
  seconds: number = DEFAULT_COUNTDOWN_SECONDS,
  paused = false
): AutoAdvanceCountdown {
  const [remaining, setRemaining] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const left = useRef(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    left.current = 0;
    setRemaining(null);
  }, [clearTimer]);

  const run = useCallback(() => {
    clearTimer();
    if (paused || left.current <= 0) return;
    timerRef.current = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      left.current -= 1;
      if (left.current <= 0) {
        cancel();
        onCompleteRef.current();
      } else {
        setRemaining(left.current);
      }
    }, 1000);
  }, [cancel, clearTimer, paused]);

  const start = useCallback(() => {
    left.current = seconds;
    setRemaining(seconds);
    run();
  }, [run, seconds]);

  useLayoutEffect(() => {
    run();
    return clearTimer;
  }, [run, clearTimer]);

  return { remaining, start, cancel };
}
