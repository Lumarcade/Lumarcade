import { preferencesStorage } from "@/lib/preferencesStorage";

export const REELS_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type ReelsPlaybackRate = (typeof REELS_RATES)[number];

export const REELS_RATE_STORAGE_KEY = "lumarcade.reels.playbackRate";
export const REELS_AUTO_ADVANCE_STORAGE_KEY = "lumarcade.reels.autoAdvance";
export const REELS_MAX_WINDOW = 30;
export const REELS_KEEP_BEHIND = 8;

export function loadAutoAdvance(): boolean {
  return preferencesStorage.getSync(REELS_AUTO_ADVANCE_STORAGE_KEY) === "1";
}

export function saveAutoAdvance(enabled: boolean): void {
  void preferencesStorage.set(REELS_AUTO_ADVANCE_STORAGE_KEY, enabled ? "1" : "0");
}

export function isReelsRate(value: unknown): value is ReelsPlaybackRate {
  return typeof value === "number" && (REELS_RATES as readonly number[]).includes(value);
}

export function loadPlaybackRate(): ReelsPlaybackRate {
  const raw = preferencesStorage.getSync(REELS_RATE_STORAGE_KEY);
  if (!raw) return 1;
  const parsed = Number(raw);
  return isReelsRate(parsed) ? parsed : 1;
}

export function savePlaybackRate(rate: ReelsPlaybackRate): void {
  void preferencesStorage.set(REELS_RATE_STORAGE_KEY, String(rate));
}

export function nextPlaybackRate(current: ReelsPlaybackRate): ReelsPlaybackRate {
  const idx = REELS_RATES.indexOf(current);
  if (idx === -1) return 1;
  return REELS_RATES[(idx + 1) % REELS_RATES.length] ?? 1;
}

/**
 * Compute how many head items to trim so the in-memory queue stays bounded
 * while keeping enough behind-buffer for smooth backward swiping.
 */
export function computeTrimCount(length: number, activeIndex: number): number {
  if (length <= REELS_MAX_WINDOW || activeIndex <= REELS_KEEP_BEHIND) {
    return 0;
  }
  const overWindow = length - REELS_MAX_WINDOW;
  const maxByCursor = activeIndex - REELS_KEEP_BEHIND;
  return Math.max(0, Math.min(overWindow, maxByCursor));
}

export type PositionStore = {
  get: (hash: string) => number;
  set: (hash: string, seconds: number) => void;
  clear: (hash: string) => void;
  size: () => number;
};

/** Bounded LRU-like map of saved playback positions (seconds) per video hash. */
export function createPositionStore(maxEntries = 40): PositionStore {
  const map = new Map<string, number>();
  return {
    get(hash: string) {
      return map.get(hash) ?? 0;
    },
    set(hash: string, seconds: number) {
      if (!hash || !Number.isFinite(seconds) || seconds < 0) return;
      if (map.has(hash)) {
        map.delete(hash);
      } else if (map.size >= maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(hash, seconds);
    },
    clear(hash: string) {
      map.delete(hash);
    },
    size() {
      return map.size;
    },
  };
}
