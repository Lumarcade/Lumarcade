import type { PigPhoto } from "@librephotos/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchReelsBatch, type ReelsOrientation } from "../../api_client/photos/hooks/useRoamPhotosQuery";

export type { ReelsOrientation };

export type ReelsPhoto = Pick<PigPhoto, "id" | "image_hash"> & {
  rating?: number;
};

export type ReelsEntry = {
  /** Stable React key unique even when the same video returns in a later round. */
  key: string;
  photo: ReelsPhoto;
};

export type ReelsBatchRequest = {
  count: number;
  orientation: ReelsOrientation;
  exclude: readonly string[];
};

export type ReelsBatchFetcher = (request: ReelsBatchRequest) => Promise<ReelsPhoto[]>;

const BATCH_SIZE = 8;
const BATCH_TIMEOUT = 12000;
const RETRY_DELAYS = [800, 2000];
const MAX_EXCLUDE = 200;
const PREFETCH_THRESHOLD = 2;

export type ReelsInitialSnapshot = {
  orientation: ReelsOrientation;
  items: ReelsEntry[];
  seenIds: string[];
};

export type ReelsQueueState = {
  items: ReelsEntry[];
  seenIds: readonly string[];
  isInitialLoading: boolean;
  isFetchingMore: boolean;
  error: unknown;
  trimStart: (count: number) => void;
  retry: () => void;
  updatePhotoRating: (hash: string, rating: number) => void;
  removeItem: (key: string) => void;
};

/**
 * Infinite random video queue for the Reels page:
 * - draws 8 videos per batch, skipping up to the last 200 shown ids;
 * - prefetches when remaining unseen items drop to 2 or fewer;
 * - wraps around cleanly once the current orientation has been exhausted;
 * - discards stale in-flight responses whenever orientation changes;
 * - can hydrate immediately from a 5-minute session snapshot without refetching.
 */
export function useReelsQueue(
  orientation: ReelsOrientation,
  activeIndex: number,
  fetcher: ReelsBatchFetcher = fetchReelsBatch,
  initialSnapshot: ReelsInitialSnapshot | null = null
): ReelsQueueState {
  const hasMatchingInitial =
    initialSnapshot !== null && initialSnapshot.orientation === orientation && initialSnapshot.items.length > 0;

  const [items, setItems] = useState<ReelsEntry[]>(() => (hasMatchingInitial ? initialSnapshot.items : []));
  const [seenIds, setSeenIds] = useState<string[]>(() => (hasMatchingInitial ? initialSnapshot.seenIds : []));
  const [isInitialLoading, setIsInitialLoading] = useState(!hasMatchingInitial);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const generationRef = useRef(0);
  // Restored snapshots may have dropped the beginning of the queue.
  const entrySeqRef = useRef(Number(items.at(-1)?.key.split("#").at(-1)) || items.length);
  const hydratedOrientationRef = useRef<ReelsOrientation | null>(hasMatchingInitial ? orientation : null);
  const deadline = useRef<number | undefined>(undefined);
  const retryTimer = useRef<number | undefined>(undefined);
  const inFlightRef = useRef(false);
  const exhaustedRef = useRef(false);
  const seenIdsRef = useRef<string[]>(hasMatchingInitial ? initialSnapshot.seenIds : []);
  const itemsLengthRef = useRef(hasMatchingInitial ? initialSnapshot.items.length : 0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const loadBatch = useCallback(
    async function load(isInitial: boolean, attempt = 0) {
      if (inFlightRef.current || exhaustedRef.current) return;
      inFlightRef.current = true;
      const gen = generationRef.current;

      if (isInitial) {
        setIsInitialLoading(true);
      } else {
        setIsFetchingMore(true);
      }
      setError(null);

      let retrying = false;
      const draw = async (exclude: readonly string[]) => {
        const pending = fetcherRef.current({ count: BATCH_SIZE, orientation, exclude });
        if (isInitial) return pending;
        // A disconnected phone may never receive either a response or a network error.
        let timer: number | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new DOMException("", "TimeoutError")), BATCH_TIMEOUT);
          deadline.current = timer;
        });
        try {
          return await Promise.race([pending, timeout]);
        } finally {
          window.clearTimeout(timer);
        }
      };
      try {
        let batch = await draw(seenIdsRef.current);
        if (gen !== generationRef.current) return;

        let wrapped = false;
        if (batch.length === 0) {
          if (itemsLengthRef.current === 0 || seenIdsRef.current.length === 0) {
            exhaustedRef.current = true;
            if (!isInitial) setError(true);
            return;
          }
          // Every video for this orientation has been shown once: start a fresh round.
          seenIdsRef.current = [];
          wrapped = true;
          batch = await draw([]);
          if (gen !== generationRef.current) return;
          if (batch.length === 0) {
            exhaustedRef.current = true;
            if (!isInitial) setError(true);
            return;
          }
        }

        const seenSet = new Set(seenIdsRef.current);
        const fresh = wrapped ? batch : batch.filter(video => !seenSet.has(video.id));
        const nextSeen = [...seenIdsRef.current, ...fresh.map(video => video.id)].slice(-MAX_EXCLUDE);
        seenIdsRef.current = nextSeen;
        setSeenIds(nextSeen);

        if (fresh.length > 0) {
          const entries: ReelsEntry[] = fresh.map(photo => {
            entrySeqRef.current += 1;
            return { key: `${photo.id}#${entrySeqRef.current}`, photo };
          });
          itemsLengthRef.current += entries.length;
          setItems(previous => [...previous, ...entries]);
        }
      } catch (caught) {
        if (gen !== generationRef.current) return;
        const delay = RETRY_DELAYS[attempt];
        if (!isInitial && delay !== undefined) {
          retrying = true;
          retryTimer.current = window.setTimeout(() => {
            if (gen !== generationRef.current) return;
            inFlightRef.current = false;
            void load(false, attempt + 1);
          }, delay);
        } else {
          setError(caught ?? true);
        }
      } finally {
        if (!retrying && gen === generationRef.current) {
          inFlightRef.current = false;
          setIsInitialLoading(false);
          setIsFetchingMore(false);
        }
      }
    },
    [orientation]
  );

  useEffect(
    () => () => {
      generationRef.current += 1;
      window.clearTimeout(deadline.current);
      window.clearTimeout(retryTimer.current);
    },
    [orientation]
  );

  // Reset and draw the first batch whenever orientation changes (skip once if hydrated from session).
  useEffect(() => {
    if (hydratedOrientationRef.current === orientation) {
      hydratedOrientationRef.current = null;
      return;
    }
    generationRef.current += 1;
    inFlightRef.current = false;
    exhaustedRef.current = false;
    seenIdsRef.current = [];
    itemsLengthRef.current = 0;
    setItems([]);
    setSeenIds([]);
    setError(null);
    setIsFetchingMore(false);
    setIsInitialLoading(true);
    void loadBatch(true);
  }, [orientation, loadBatch]);

  // Prefetch the next batch once the user is within PREFETCH_THRESHOLD of the end.
  useEffect(() => {
    if (isInitialLoading || error || items.length === 0) return;
    const remaining = items.length - 1 - activeIndex;
    if (remaining <= PREFETCH_THRESHOLD) {
      void loadBatch(false);
    }
  }, [activeIndex, items.length, isInitialLoading, error, loadBatch]);

  const retry = useCallback(() => {
    exhaustedRef.current = false;
    void loadBatch(itemsLengthRef.current === 0);
  }, [loadBatch]);

  const updatePhotoRating = useCallback((hash: string, rating: number) => {
    setItems(previous =>
      previous.map(entry => {
        const entryHash = entry.photo.image_hash || entry.photo.id;
        if (entryHash !== hash) return entry;
        return {
          ...entry,
          photo: { ...entry.photo, rating },
        };
      })
    );
  }, []);

  const removeItem = useCallback((key: string) => {
    setItems(previous => {
      const next = previous.filter(entry => entry.key !== key);
      itemsLengthRef.current = next.length;
      return next;
    });
  }, []);

  const trimStart = useCallback((count: number) => {
    if (count <= 0) return;
    setItems(previous => {
      const drop = Math.min(count, previous.length);
      const next = previous.slice(drop);
      itemsLengthRef.current = next.length;
      return next;
    });
  }, []);

  return {
    items,
    trimStart,
    seenIds,
    isInitialLoading,
    isFetchingMore,
    error,
    retry,
    updatePhotoRating,
    removeItem,
  };
}
