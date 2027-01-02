import { useCallback, useEffect, useRef, useState } from "react";
import { endpoints, useApiClient, type PigPhoto } from "@librephotos/api-client";
import { computeTrimCount, REELS_KEEP_BEHIND, REELS_MAX_WINDOW } from "../reels/reelsPlayback";

export type RoamFetcher = (exclude: readonly string[]) => Promise<PigPhoto[]>;

const ROAM_BATCH_SIZE = 5;
const MAX_EXCLUDE = 200;

export const ROAM_MAX_WINDOW = REELS_MAX_WINDOW;
export const ROAM_KEEP_BEHIND = REELS_KEEP_BEHIND;

export type RoamQueueState = {
  items: PigPhoto[];
  index: number;
};

export function trimRoamQueue(items: PigPhoto[], index: number): RoamQueueState {
  const drop = computeTrimCount(items.length, index);
  if (drop <= 0) {
    return { items, index };
  }
  const nextItems = items.slice(drop);
  const nextIndex = nextItems.length === 0 ? 0 : Math.max(0, Math.min(nextItems.length - 1, index - drop));
  return { items: nextItems, index: nextIndex };
}

export function useRoamQueue(enabled: boolean, customFetcher?: RoamFetcher) {
  const client = useApiClient();
  const [queue, setQueue] = useState<RoamQueueState>({ items: [], index: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const queueRef = useRef<RoamQueueState>(queue);
  const seenIdsRef = useRef<string[]>([]);
  const inFlightRef = useRef(false);
  const exhaustedRef = useRef(false);

  const commitQueue = useCallback((updater: (prev: RoamQueueState) => RoamQueueState) => {
    const nextState = updater(queueRef.current);
    queueRef.current = nextState;
    setQueue(nextState);
    return nextState;
  }, []);

  const defaultFetcher = useCallback<RoamFetcher>(
    (exclude) =>
      endpoints.fetchRoamPhotos(client, {
        count: ROAM_BATCH_SIZE,
        videosOnly: false,
        exclude,
      }),
    [client]
  );

  const fetcherRef = useRef<RoamFetcher>(customFetcher ?? defaultFetcher);
  fetcherRef.current = customFetcher ?? defaultFetcher;

  const drawBatch = useCallback(
    async (isInitial: boolean) => {
      if (!enabled || inFlightRef.current || exhaustedRef.current) return;
      inFlightRef.current = true;
      if (isInitial) setIsLoading(true);
      else setIsFetchingMore(true);
      setError(null);

      try {
        let batch = await fetcherRef.current(seenIdsRef.current);
        let wrapped = false;
        if (batch.length === 0) {
          if (seenIdsRef.current.length === 0) {
            exhaustedRef.current = true;
            return;
          }
          seenIdsRef.current = [];
          wrapped = true;
          batch = await fetcherRef.current([]);
          if (batch.length === 0) {
            exhaustedRef.current = true;
            return;
          }
        }
        const seen = new Set(seenIdsRef.current);
        const fresh = wrapped ? batch : batch.filter((p) => !seen.has(p.id));
        seenIdsRef.current = [...seenIdsRef.current, ...fresh.map((p) => p.id)].slice(-MAX_EXCLUDE);
        if (fresh.length > 0) {
          commitQueue((prev) => trimRoamQueue([...prev.items, ...fresh], prev.index));
        }
      } catch (err) {
        setError(err ?? true);
      } finally {
        inFlightRef.current = false;
        setIsLoading(false);
        setIsFetchingMore(false);
      }
    },
    [commitQueue, enabled]
  );

  useEffect(() => {
    seenIdsRef.current = [];
    exhaustedRef.current = false;
    commitQueue(() => ({ items: [], index: 0 }));
    setError(null);
    if (enabled) {
      void drawBatch(true);
    } else {
      setIsLoading(false);
    }
  }, [commitQueue, enabled, drawBatch]);

  const next = useCallback(() => {
    let shouldFetch = false;
    commitQueue((prev) => {
      if (prev.items.length === 0) return prev;
      const target = prev.index + 1;
      const nextIndex = target < prev.items.length ? target : prev.index;
      if (prev.items.length - 1 - nextIndex <= 1) {
        shouldFetch = true;
      }
      return trimRoamQueue(prev.items, nextIndex);
    });
    if (shouldFetch) {
      void drawBatch(false);
    }
  }, [commitQueue, drawBatch]);

  const prev = useCallback(() => {
    commitQueue((cur) => ({ ...cur, index: Math.max(0, cur.index - 1) }));
  }, [commitQueue]);

  const refresh = useCallback(() => {
    exhaustedRef.current = false;
    seenIdsRef.current = [];
    commitQueue(() => ({ items: [], index: 0 }));
    void drawBatch(true);
  }, [commitQueue, drawBatch]);

  const updateRating = useCallback(
    (hash: string, rating: number) => {
      commitQueue((cur) => ({
        ...cur,
        items: cur.items.map((p) => ((p.image_hash || p.id) === hash ? { ...p, rating } : p)),
      }));
    },
    [commitQueue]
  );

  return {
    current: queue.items[queue.index] ?? null,
    index: queue.index,
    total: queue.items.length,
    isLoading,
    isFetchingMore,
    error,
    next,
    prev,
    refresh,
    updateRating,
  };
}
