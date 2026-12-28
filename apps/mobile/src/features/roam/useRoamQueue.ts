import { useCallback, useEffect, useRef, useState } from "react";
import { endpoints, useApiClient, type PigPhoto } from "@librephotos/api-client";

export type RoamFetcher = (exclude: readonly string[]) => Promise<PigPhoto[]>;

const ROAM_BATCH_SIZE = 5;
const MAX_EXCLUDE = 200;

export function useRoamQueue(enabled: boolean, customFetcher?: RoamFetcher) {
  const client = useApiClient();
  const [items, setItems] = useState<PigPhoto[]>([]);
  const [index, setIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const seenIdsRef = useRef<string[]>([]);
  const inFlightRef = useRef(false);
  const exhaustedRef = useRef(false);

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
          setItems((prev) => [...prev, ...fresh]);
        }
      } catch (err) {
        setError(err ?? true);
      } finally {
        inFlightRef.current = false;
        setIsLoading(false);
        setIsFetchingMore(false);
      }
    },
    [enabled]
  );

  useEffect(() => {
    seenIdsRef.current = [];
    exhaustedRef.current = false;
    setItems([]);
    setIndex(0);
    setError(null);
    if (enabled) {
      void drawBatch(true);
    } else {
      setIsLoading(false);
    }
  }, [enabled, drawBatch]);

  const next = useCallback(() => {
    setIndex((prev) => {
      const target = prev + 1;
      if (items.length - 1 - target <= 1) {
        void drawBatch(false);
      }
      return target < items.length ? target : prev;
    });
  }, [drawBatch, items.length]);

  const prev = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1));
  }, []);

  const refresh = useCallback(() => {
    exhaustedRef.current = false;
    seenIdsRef.current = [];
    setItems([]);
    setIndex(0);
    void drawBatch(true);
  }, [drawBatch]);

  const updateRating = useCallback((hash: string, rating: number) => {
    setItems((list) =>
      list.map((p) => ((p.image_hash || p.id) === hash ? { ...p, rating } : p))
    );
  }, []);

  return {
    current: items[index] ?? null,
    index,
    total: items.length,
    isLoading,
    isFetchingMore,
    error,
    next,
    prev,
    refresh,
    updateRating,
  };
}
