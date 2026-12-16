import { useCallback, useEffect, useRef, useState } from "react";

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
  seconds: number = DEFAULT_COUNTDOWN_SECONDS
): AutoAdvanceCountdown {
  const [remaining, setRemaining] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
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
    setRemaining(null);
  }, [clearTimer]);

  const start = useCallback(() => {
    clearTimer();
    setRemaining(seconds);
    let left = seconds;
    timerRef.current = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearTimer();
        setRemaining(null);
        onCompleteRef.current();
      } else {
        setRemaining(left);
      }
    }, 1000);
  }, [clearTimer, seconds]);

  useEffect(() => clearTimer, [clearTimer]);

  return { remaining, start, cancel };
}
