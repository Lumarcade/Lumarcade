import { useCallback, useEffect, useRef, useState } from "react";
import { endpoints, useApiClient, type PigPhoto } from "@librephotos/api-client";

export type RoamOrientation = "all" | "portrait" | "landscape";

export type ReelsEntry = {
  key: string;
  photo: PigPhoto;
};

export type ReelsBatchRequest = {
  count: number;
  orientation: RoamOrientation;
  exclude: readonly string[];
};

export type ReelsBatchFetcher = (request: ReelsBatchRequest) => Promise<PigPhoto[]>;

const BATCH_SIZE = 8;
const MAX_EXCLUDE = 200;
const PREFETCH_THRESHOLD = 2;

export function useReelsQueue(
  orientation: RoamOrientation,
  activeIndex: number,
  enabled: boolean,
  customFetcher?: ReelsBatchFetcher
) {
  const client = useApiClient();
  const [items, setItems] = useState<ReelsEntry[]>([]);
  const [seenIds, setSeenIds] = useState<string[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const generationRef = useRef(0);
  const entrySeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const exhaustedRef = useRef(false);
  const seenIdsRef = useRef<string[]>([]);
  const itemsLengthRef = useRef(0);

  const defaultFetcher = useCallback<ReelsBatchFetcher>(
    (req) =>
      endpoints.fetchRoamPhotos(client, {
        count: req.count,
        videosOnly: true,
        orientation: req.orientation,
        exclude: req.exclude,
      }),
    [client]
  );

  const fetcherRef = useRef<ReelsBatchFetcher>(customFetcher ?? defaultFetcher);
  fetcherRef.current = customFetcher ?? defaultFetcher;

  const loadBatch = useCallback(
    async (isInitial: boolean) => {
      if (!enabled || inFlightRef.current || exhaustedRef.current) return;
      inFlightRef.current = true;
      const gen = generationRef.current;

      if (isInitial) setIsInitialLoading(true);
      else setIsFetchingMore(true);
      setError(null);

      try {
        let batch = await fetcherRef.current({
          count: BATCH_SIZE,
          orientation,
          exclude: seenIdsRef.current,
        });
        if (gen !== generationRef.current) return;

        let wrapped = false;
        if (batch.length === 0) {
          if (itemsLengthRef.current === 0 || seenIdsRef.current.length === 0) {
            exhaustedRef.current = true;
            return;
          }
          seenIdsRef.current = [];
          wrapped = true;
          batch = await fetcherRef.current({
            count: BATCH_SIZE,
            orientation,
            exclude: [],
          });
          if (gen !== generationRef.current) return;
          if (batch.length === 0) {
            exhaustedRef.current = true;
            return;
          }
        }

        const seenSet = new Set(seenIdsRef.current);
        const fresh = wrapped ? batch : batch.filter((v) => !seenSet.has(v.id));
        const nextSeen = [...seenIdsRef.current, ...fresh.map((v) => v.id)].slice(-MAX_EXCLUDE);
        seenIdsRef.current = nextSeen;
        setSeenIds(nextSeen);

        if (fresh.length > 0) {
          const entries: ReelsEntry[] = fresh.map((photo) => {
            entrySeqRef.current += 1;
            return { key: `${photo.id}#${entrySeqRef.current}`, photo };
          });
          itemsLengthRef.current += entries.length;
          setItems((prev) => [...prev, ...entries]);
        }
      } catch (err) {
        if (gen === generationRef.current) {
          setError(err ?? true);
        }
      } finally {
        if (gen === generationRef.current) {
          inFlightRef.current = false;
          setIsInitialLoading(false);
          setIsFetchingMore(false);
        }
      }
    },
    [enabled, orientation]
  );

  useEffect(() => {
    generationRef.current += 1;
    inFlightRef.current = false;
    exhaustedRef.current = false;
    seenIdsRef.current = [];
    itemsLengthRef.current = 0;
    setItems([]);
    setSeenIds([]);
    setError(null);
    setIsFetchingMore(false);
    if (enabled) {
      setIsInitialLoading(true);
      void loadBatch(true);
    } else {
      setIsInitialLoading(false);
    }
    return () => {
      generationRef.current += 1;
    };
  }, [orientation, enabled, loadBatch]);

  useEffect(() => {
    if (!enabled || isInitialLoading || error || items.length === 0) return;
    if (items.length - 1 - activeIndex <= PREFETCH_THRESHOLD) {
      void loadBatch(false);
    }
  }, [activeIndex, enabled, error, isInitialLoading, items.length, loadBatch]);

  const retry = useCallback(() => {
    exhaustedRef.current = false;
    void loadBatch(itemsLengthRef.current === 0);
  }, [loadBatch]);

  const trimStart = useCallback((count: number) => {
    if (count <= 0) return;
    setItems((prev) => {
      const drop = Math.min(count, prev.length);
      const next = prev.slice(drop);
      itemsLengthRef.current = next.length;
      return next;
    });
  }, []);

  const removeItem = useCallback((key: string) => {
    setItems((prev) => {
      const next = prev.filter((e) => e.key !== key);
      itemsLengthRef.current = next.length;
      return next;
    });
  }, []);

  const updateRating = useCallback((hash: string, rating: number) => {
    setItems((prev) =>
      prev.map((e) => ((e.photo.image_hash || e.photo.id) === hash ? { ...e, photo: { ...e.photo, rating } } : e))
    );
  }, []);

  return {
    items,
    seenIds,
    isInitialLoading,
    isFetchingMore,
    error,
    retry,
    trimStart,
    removeItem,
    updateRating,
  };
}
