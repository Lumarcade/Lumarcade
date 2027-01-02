import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { liveQueryKey, useOptionalDbContext, useReactiveQuery, type ReactiveQueryKey } from "@/db/provider";
import {
  NO_TIMELINE_FILTER,
  timelineBuckets,
  timelinePage,
  timelineRowKey,
  undatedTimelineCount,
  undatedTimelineRows,
  type AppDatabase,
  type MergedTimelineRow,
  type TimelineBucket,
  type TimelineCursor,
  type TimelineFilter,
} from "@librephotos/local-db";
import type { TimelineItem } from "@/components/TimelineList";
import { UNDATED_DAY } from "./density";

export const TIMELINE_PAGE = 120;
const PAGE = TIMELINE_PAGE;
export const REFRESH_THROTTLE_MS = 300;
export const REFRESH_PREFIX_PAGES = 2;

export type TimelinePageResult = {
  items: TimelineItem[];
  nextCursor: TimelineCursor | null;
};

export function rowToItem(r: MergedTimelineRow): TimelineItem {
  return {
    key: timelineRowKey(r),
    photoId: r.remote_id,
    imageHash: r.image_hash,
    type: r.type,
    aspectRatio: r.aspect_ratio,
    dominantColor: r.dominant_color,
    thumbhash: r.thumbhash,
    localUri: r.local_uri,
    processing: r.processing === 1,
    isFavorite: r.is_favorite === 1,
    day: r.bucket_day,
    ownerId: r.owner_id ?? undefined,
    durationMs: r.video_length_ms,
  };
}

/**
 * Reactive, growing-window timeline over the mirror. The visible window
 * (`limit`) re-queries from the top on every DB commit (live query) and grows
 * by a page on scroll. Keyset pagination is available in the query layer for a
 * future windowed refinement; a growing window keeps Phase 1 simple + reactive.
 */
/**
 * Every table `timelinePage` reads, across both of its shapes: the remote fast
 * path (`remote_photo` only) and the merged `UNION ALL` (adds the three local
 * media tables, including the `backup_selection` join). Declared so the query is
 * not re-run by unrelated churn — during a scan that is `job_queue`, `sync_log`
 * and `app_meta` on essentially every job.
 */
const TIMELINE_TABLES = [
  "remote_photo",
  "local_asset",
  "local_album",
  "local_album_asset",
  // The camera-roll rows' "processing on the server" badge (#2740).
  "upload_queue",
] as const;

/**
 * `filter` narrows the timeline (the filter sheet). Its fields, not its
 * identity, are the query's dependencies, so a filter rebuilt on every render
 * does not re-run the query.
 */
export const TIMELINE_BUCKET_TABLES = ["remote_photo", "local_asset", "local_album", "local_album_asset"] as const;

const NO_ITEMS: TimelineItem[] = [];
const NO_BUCKETS: TimelineBucket[] = [];

function filterKey(f: TimelineFilter): readonly unknown[] {
  return [f.media, f.favorites, f.hideScreenshots, f.hideDocuments];
}

export function timelinePageKey(limit: number, filter: TimelineFilter): ReactiveQueryKey {
  return ["timeline-page", limit, ...filterKey(filter)];
}

export function timelineBucketsKey(filter: TimelineFilter): ReactiveQueryKey {
  return ["timeline-buckets", ...filterKey(filter)];
}

function undatedItem(r: MergedTimelineRow): TimelineItem {
  return { ...rowToItem(r), day: UNDATED_DAY };
}

export function useUndatedCount(filter: TimelineFilter): number {
  const { media, favorites, hideScreenshots, hideDocuments } = filter;
  const { data } = useReactiveQuery(
    ["timeline-undated-count", ...filterKey(filter)],
    async (db) => await undatedTimelineCount(db, { media, favorites, hideScreenshots, hideDocuments }),
    0,
    { tables: TIMELINE_BUCKET_TABLES, keepPrevious: true }
  );
  return data;
}

async function readTimelinePage(
  db: AppDatabase,
  limit: number,
  filter: TimelineFilter,
  cursor: TimelineCursor | null = null
): Promise<TimelinePageResult> {
  const page = await timelinePage(db, { limit, cursor, direction: "older", filter });
  return {
    items: page.rows.map(rowToItem),
    nextCursor: page.nextCursor,
  };
}

export function appendUniqueItems(existing: TimelineItem[], incoming: TimelineItem[]): TimelineItem[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.key));
  const extra: TimelineItem[] = [];
  for (const item of incoming) {
    if (!seen.has(item.key)) {
      seen.add(item.key);
      extra.push(item);
    }
  }
  return extra.length > 0 ? [...existing, ...extra] : existing;
}

export function mergeRefreshedPrefix(
  freshPrefix: TimelineItem[],
  freshNextCursor: TimelineCursor | null,
  prevItems: TimelineItem[],
  prevNextCursor: TimelineCursor | null
): TimelinePageResult {
  if (
    freshNextCursor === null ||
    prevItems.length <= freshPrefix.length ||
    prevItems.length <= PAGE * REFRESH_PREFIX_PAGES
  ) {
    return { items: freshPrefix, nextCursor: freshNextCursor };
  }
  const freshKeys = new Set(freshPrefix.map((item) => item.key));
  let cutIdx = -1;
  for (let i = prevItems.length - 1; i >= 0; i -= 1) {
    if (freshKeys.has(prevItems[i].key)) {
      cutIdx = i;
      break;
    }
  }
  if (cutIdx === -1) {
    return { items: freshPrefix, nextCursor: freshNextCursor };
  }
  const tail: TimelineItem[] = [];
  for (let i = cutIdx + 1; i < prevItems.length; i += 1) {
    const item = prevItems[i];
    if (!freshKeys.has(item.key)) {
      tail.push(item);
    }
  }
  return { items: [...freshPrefix, ...tail], nextCursor: prevNextCursor };
}

export function useTimelineBuckets(filter: TimelineFilter): { buckets: TimelineBucket[]; loading: boolean } {
  const { media, favorites, hideScreenshots, hideDocuments } = filter;
  const { data, loading } = useReactiveQuery(
    timelineBucketsKey(filter),
    async (db) => await timelineBuckets(db, { media, favorites, hideScreenshots, hideDocuments }),
    NO_BUCKETS,
    { tables: TIMELINE_BUCKET_TABLES, keepPrevious: true }
  );
  return { buckets: data, loading };
}

export async function prefetchTimeline(queries: QueryClient, db: AppDatabase, filter: TimelineFilter): Promise<void> {
  await Promise.all([
    queries.prefetchQuery({
      queryKey: liveQueryKey(timelinePageKey(PAGE, filter)),
      queryFn: () => readTimelinePage(db, PAGE, filter),
      meta: { tables: TIMELINE_TABLES },
    }),
    queries.prefetchQuery({
      queryKey: liveQueryKey(timelineBucketsKey(filter)),
      queryFn: async () => await timelineBuckets(db, filter),
      meta: { tables: TIMELINE_BUCKET_TABLES },
    }),
  ]);
}

export function useMirrorTimeline(filter: TimelineFilter = NO_TIMELINE_FILTER) {
  const dbCtx = useOptionalDbContext();
  if (!dbCtx) throw new Error("useMirrorTimeline must be used within a DbProvider");
  const { db, hub, queries } = dbCtx;

  const { media, favorites, hideScreenshots, hideDocuments } = filter;
  const activeFilter = useMemo<TimelineFilter>(
    () => ({ media, favorites, hideScreenshots, hideDocuments }),
    [media, favorites, hideScreenshots, hideDocuments]
  );

  const [dated, setDated] = useState<TimelineItem[]>(() => {
    const cached = queries.getQueryData<TimelinePageResult>(liveQueryKey(timelinePageKey(PAGE, activeFilter)));
    return cached?.items ?? NO_ITEMS;
  });
  const [loading, setLoading] = useState(true);
  const [datedDone, setDatedDone] = useState(false);
  const [undatedLimit, setUndatedLimit] = useState(PAGE);

  const generationRef = useRef(0);
  const datedRef = useRef<TimelineItem[]>(dated);
  const nextCursorRef = useRef<TimelineCursor | null>(null);
  const loadingMoreRef = useRef(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRefreshAtRef = useRef(0);
  const refreshPendingRef = useRef(false);
  const refreshInFlightRef = useRef(false);

  useEffect(() => {
    const gen = generationRef.current + 1;
    generationRef.current = gen;
    if (refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    refreshPendingRef.current = false;
    refreshInFlightRef.current = false;
    loadingMoreRef.current = false;
    nextCursorRef.current = null;
    setDatedDone(false);
    setUndatedLimit(PAGE);
    setLoading(true);

    const runInitial = async () => {
      try {
        const page = await readTimelinePage(db, PAGE, activeFilter, null);
        if (generationRef.current !== gen) return;
        datedRef.current = page.items;
        nextCursorRef.current = page.nextCursor;
        setDated(page.items);
        setDatedDone(page.nextCursor === null);
        queries.setQueryData(liveQueryKey(timelinePageKey(PAGE, activeFilter)), page);
      } finally {
        if (generationRef.current === gen) {
          setLoading(false);
        }
      }
    };
    void runInitial();

    const runLightweightRefresh = async () => {
      if (generationRef.current !== gen) return;
      if (refreshInFlightRef.current) {
        refreshPendingRef.current = true;
        return;
      }
      refreshInFlightRef.current = true;
      refreshPendingRef.current = false;
      lastRefreshAtRef.current = Date.now();
      try {
        const pagesToRefresh = Math.min(
          REFRESH_PREFIX_PAGES,
          Math.max(1, Math.ceil(datedRef.current.length / PAGE))
        );
        let freshPrefix: TimelineItem[] = [];
        let cursor: TimelineCursor | null = null;
        let freshNextCursor: TimelineCursor | null = null;
        let firstPage: TimelinePageResult | null = null;
        for (let i = 0; i < pagesToRefresh; i += 1) {
          const page = await readTimelinePage(db, PAGE, activeFilter, cursor);
          if (generationRef.current !== gen) return;
          if (i === 0) firstPage = page;
          freshPrefix = appendUniqueItems(freshPrefix, page.items);
          freshNextCursor = page.nextCursor;
          if (page.nextCursor === null || page.items.length === 0) {
            break;
          }
          cursor = page.nextCursor;
        }
        if (firstPage) {
          queries.setQueryData(liveQueryKey(timelinePageKey(PAGE, activeFilter)), firstPage);
        }
        const merged = mergeRefreshedPrefix(
          freshPrefix,
          freshNextCursor,
          datedRef.current,
          nextCursorRef.current
        );
        datedRef.current = merged.items;
        nextCursorRef.current = merged.nextCursor;
        setDated(merged.items);
        setDatedDone(merged.nextCursor === null);
      } finally {
        if (generationRef.current === gen) {
          refreshInFlightRef.current = false;
          if (refreshPendingRef.current && refreshTimerRef.current === null) {
            refreshTimerRef.current = setTimeout(() => {
              refreshTimerRef.current = null;
              void runLightweightRefresh();
            }, REFRESH_THROTTLE_MS);
          }
        }
      }
    };

    const scheduleRefresh = () => {
      if (generationRef.current !== gen) return;
      if (refreshInFlightRef.current) {
        refreshPendingRef.current = true;
        return;
      }
      const elapsed = Date.now() - lastRefreshAtRef.current;
      if (elapsed >= REFRESH_THROTTLE_MS) {
        if (refreshTimerRef.current !== null) {
          clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = null;
        }
        void runLightweightRefresh();
        return;
      }
      if (refreshTimerRef.current === null) {
        const waitMs = Math.max(0, REFRESH_THROTTLE_MS - elapsed);
        refreshTimerRef.current = setTimeout(() => {
          refreshTimerRef.current = null;
          void runLightweightRefresh();
        }, waitMs);
      }
    };

    const unwatch = hub.watch(TIMELINE_TABLES, scheduleRefresh);
    return () => {
      unwatch();
      if (refreshTimerRef.current !== null) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      generationRef.current += 1;
    };
  }, [db, hub, queries, activeFilter]);

  const { data: undated } = useReactiveQuery(
    ["timeline-undated", datedDone ? undatedLimit : 0, ...filterKey(activeFilter)],
    async (curDb) =>
      datedDone
        ? (await undatedTimelineRows(curDb, { limit: undatedLimit, filter: activeFilter })).map(undatedItem)
        : NO_ITEMS,
    NO_ITEMS,
    { tables: TIMELINE_BUCKET_TABLES, keepPrevious: true }
  );

  const items = useMemo(() => (datedDone && undated.length > 0 ? [...dated, ...undated] : dated), [datedDone, dated, undated]);

  const loadMore = useCallback(() => {
    if (!datedDone) {
      if (loadingMoreRef.current || !nextCursorRef.current) return;
      const gen = generationRef.current;
      const cursor = nextCursorRef.current;
      loadingMoreRef.current = true;
      void (async () => {
        try {
          const page = await readTimelinePage(db, PAGE, activeFilter, cursor);
          if (generationRef.current !== gen) return;
          const merged = appendUniqueItems(datedRef.current, page.items);
          datedRef.current = merged;
          nextCursorRef.current = page.nextCursor;
          setDated(merged);
          setDatedDone(page.nextCursor === null);
        } finally {
          if (generationRef.current === gen) {
            loadingMoreRef.current = false;
          }
        }
      })();
    } else if (undated.length >= undatedLimit) {
      setUndatedLimit((n) => n + PAGE);
    }
  }, [db, activeFilter, datedDone, undated.length, undatedLimit]);

  /** Load additional cursor segments until at least `count` rows are in memory (a scrubber jump). */
  const loadAtLeast = useCallback(
    (count: number) => {
      if (loadingMoreRef.current || datedRef.current.length >= count || !nextCursorRef.current) return;
      const gen = generationRef.current;
      loadingMoreRef.current = true;
      void (async () => {
        try {
          while (
            generationRef.current === gen &&
            datedRef.current.length < count &&
            nextCursorRef.current !== null
          ) {
            const page = await readTimelinePage(db, PAGE, activeFilter, nextCursorRef.current);
            if (generationRef.current !== gen) return;
            const merged = appendUniqueItems(datedRef.current, page.items);
            datedRef.current = merged;
            nextCursorRef.current = page.nextCursor;
            setDated(merged);
            setDatedDone(page.nextCursor === null);
            if (page.items.length === 0) break;
          }
        } finally {
          if (generationRef.current === gen) {
            loadingMoreRef.current = false;
          }
        }
      })();
    },
    [db, activeFilter]
  );

  return { items, loading, loadMore, loadAtLeast };
}
