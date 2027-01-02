import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  ApiError,
  endpoints,
  type ApiClient,
  type VaultAlbum,
  type VaultItem,
  type VaultNameEntry,
} from "@librephotos/api-client";
import { UNDATED_DAY, type TimelineItem } from "@/components/TimelineList";
import type { MediaSourceContextValue } from "@/features/mediaSource/MediaSourceContext";
import {
  VAULT_GRANT_TTL_MS,
  VAULT_PLAYBACK_IDLE_TIMEOUT_MS,
} from "@/features/vault/privateDoor";
import type { LockReason } from "@/features/vault/useVaultSessionController";

export type VaultScope = "all" | "trash" | number;
export type MediaFilter = "all" | "photo" | "video";
export type BrowseMode = "timeline" | "names";

export type ViewerState = {
  items: VaultItem[];
  initialIndex: number;
};

const VAULT_PAGE_SIZE = 200;

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function mergeUniqueVaultItems(prev: VaultItem[], incoming: VaultItem[]): VaultItem[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((item) => item.id));
  const next = [...prev];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      next.push(item);
    }
  }
  return next;
}

export type UseVaultBrowserDataOptions = {
  privateClient: ApiClient;
  grant: string | null;
  grantRef: { current: string | null };
  mountedRef: { current: boolean };
  mediaSource: MediaSourceContextValue;
  renewSessionWindow: (ttlMs: number) => void;
  handleApiError: (error: unknown, opts?: { allowRetry?: boolean }) => void;
  lockSession: (reason: LockReason) => void;
  setErrorMessage: (message: string | null) => void;
  setCanRetryLoad: (value: boolean) => void;
  setViewerState: Dispatch<SetStateAction<ViewerState | null>>;
  clearSelection: () => void;
  pruneSelection: (validIds: Set<number>) => void;
};

/**
 * Ephemeral in-memory data layer for the unlocked vault browser:
 * scope/filter/mode state, paginated timeline & trash fetches with AbortController
 * cancellation, debounced pure-text name lookup, and on-demand item pull.
 */
export function useVaultBrowserData({
  privateClient,
  grant,
  grantRef,
  mountedRef,
  mediaSource,
  renewSessionWindow,
  handleApiError,
  lockSession,
  setErrorMessage,
  setCanRetryLoad,
  setViewerState,
  clearSelection,
  pruneSelection,
}: UseVaultBrowserDataOptions) {
  const [scope, setScope] = useState<VaultScope>("all");
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [browseMode, setBrowseMode] = useState<BrowseMode>("timeline");
  const [albums, setAlbums] = useState<VaultAlbum[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [names, setNames] = useState<VaultNameEntry[]>([]);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [pullingId, setPullingId] = useState<number | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const pageRef = useRef(0);
  const hasNextPageRef = useRef(false);
  const loadingPageRef = useRef(false);
  const prevScopeRef = useRef<VaultScope>(scope);
  const requestSeqRef = useRef(0);
  const pullSeqRef = useRef(0);

  const inTrash = scope === "trash";
  const useItemSource = inTrash || browseMode === "timeline";

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      pullSeqRef.current += 1;
      listAbortRef.current?.abort();
      listAbortRef.current = null;
    };
  }, []);

  // Debounce search input without scheduling redundant timers when already settled.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [debouncedQuery, searchInput]);

  // Clear selection whenever scope, browse mode, or session grant changes.
  useEffect(() => {
    clearSelection();
  }, [browseMode, clearSelection, grant, scope]);

  // Keep selection strictly scoped to live items in memory.
  useEffect(() => {
    pruneSelection(new Set(items.map((item) => item.id)));
  }, [items, pruneSelection]);

  // Load album list once unlocked (gracefully degrades on non-403 errors).
  useEffect(() => {
    if (!grant) return;
    let cancelled = false;
    void endpoints
      .fetchVaultAlbums(privateClient, grant)
      .then((list) => {
        if (!cancelled && mountedRef.current && grantRef.current === grant) {
          setAlbums(list);
        }
      })
      .catch((error: unknown) => {
        if (cancelled || !mountedRef.current || grantRef.current !== grant) return;
        if (error instanceof ApiError && error.status === 403 && error.serverCode !== "private_door_lan_only") {
          lockSession("expired_403");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [grant, grantRef, lockSession, mountedRef, privateClient]);

  // Load page 1 for grouped timeline & trash views; subsequent pages stream in via onEndReached.
  useEffect(() => {
    if (!grant || !useItemSource) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    const selectedAlbumId = typeof scope === "number" ? scope : null;
    const scopeChanged = prevScopeRef.current !== scope;
    prevScopeRef.current = scope;

    pageRef.current = 0;
    hasNextPageRef.current = false;
    loadingPageRef.current = true;
    if (scopeChanged) {
      setItems([]);
      setTotalCount(null);
    }
    setHasNextPage(false);
    setListLoading(true);
    setErrorMessage(null);
    setCanRetryLoad(false);

    const pageOpts = {
      page: 1,
      pageSize: VAULT_PAGE_SIZE,
      mediaType: mediaFilter,
      signal: controller.signal,
    };

    const request = inTrash
      ? endpoints.fetchVaultTrashedItemsPage(privateClient, grant, pageOpts)
      : selectedAlbumId !== null
        ? endpoints.fetchVaultAlbumItemsPage(privateClient, selectedAlbumId, grant, pageOpts)
        : endpoints.fetchVaultItemsPage(privateClient, grant, pageOpts);

    void request
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        setItems(res.results);
        setTotalCount(res.count);
        pageRef.current = 1;
        const more = Boolean(res.next);
        hasNextPageRef.current = more;
        setHasNextPage(more);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (requestSeqRef.current === seq) {
          loadingPageRef.current = false;
          if (mountedRef.current) {
            setListLoading(false);
          }
        }
      });

    return () => {
      controller.abort();
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
    };
  }, [
    grant,
    grantRef,
    handleApiError,
    inTrash,
    mediaFilter,
    mountedRef,
    privateClient,
    refreshSeq,
    renewSessionWindow,
    scope,
    setCanRetryLoad,
    setErrorMessage,
    useItemSource,
  ]);

  const handleTimelineEndReached = useCallback(() => {
    const activeGrant = grantRef.current;
    if (!activeGrant || !useItemSource || loadingPageRef.current || !hasNextPageRef.current) {
      return;
    }
    const nextPage = pageRef.current + 1;
    const selectedAlbumId = typeof scope === "number" ? scope : null;
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    loadingPageRef.current = true;

    const pageOpts = {
      page: nextPage,
      pageSize: VAULT_PAGE_SIZE,
      mediaType: mediaFilter,
      signal: controller.signal,
    };

    const request = inTrash
      ? endpoints.fetchVaultTrashedItemsPage(privateClient, activeGrant, pageOpts)
      : selectedAlbumId !== null
        ? endpoints.fetchVaultAlbumItemsPage(privateClient, selectedAlbumId, activeGrant, pageOpts)
        : endpoints.fetchVaultItemsPage(privateClient, activeGrant, pageOpts);

    void request
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== activeGrant
        ) {
          return;
        }
        setItems((prev) => mergeUniqueVaultItems(prev, res.results));
        setTotalCount(res.count);
        pageRef.current = nextPage;
        const more = Boolean(res.next);
        hasNextPageRef.current = more;
        setHasNextPage(more);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== activeGrant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (requestSeqRef.current === seq) {
          loadingPageRef.current = false;
        }
        if (listAbortRef.current === controller) {
          listAbortRef.current = null;
        }
      });
  }, [grantRef, handleApiError, inTrash, mediaFilter, mountedRef, privateClient, renewSessionWindow, scope, useItemSource]);

  // Load pure-text names for optional fast name lookup mode.
  useEffect(() => {
    if (!grant || useItemSource) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++requestSeqRef.current;
    const selectedAlbumId = typeof scope === "number" ? scope : null;

    setListLoading(true);
    setErrorMessage(null);
    setCanRetryLoad(false);

    void endpoints
      .fetchVaultNames(privateClient, grant, {
        query: debouncedQuery,
        albumId: selectedAlbumId,
        signal: controller.signal,
      })
      .then((res) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        setNames(res.results);
        renewSessionWindow(VAULT_GRANT_TTL_MS);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          !mountedRef.current ||
          requestSeqRef.current !== seq ||
          grantRef.current !== grant
        ) {
          return;
        }
        handleApiError(error, { allowRetry: true });
      })
      .finally(() => {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setListLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
    };
  }, [
    debouncedQuery,
    grant,
    grantRef,
    handleApiError,
    mountedRef,
    privateClient,
    refreshSeq,
    renewSessionWindow,
    scope,
    setCanRetryLoad,
    setErrorMessage,
    useItemSource,
  ]);

  const handlePullItem = useCallback(
    (itemId: number) => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return;
      const seq = ++pullSeqRef.current;
      setPullingId(itemId);
      setErrorMessage(null);
      setCanRetryLoad(false);

      void endpoints
        .pullVaultItem(privateClient, itemId, activeGrant)
        .then((item) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          setViewerState({ items: [item], initialIndex: 0 });
          renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
        })
        .catch((error: unknown) => {
          if (!mountedRef.current || pullSeqRef.current !== seq || grantRef.current !== activeGrant) return;
          handleApiError(error);
        })
        .finally(() => {
          if (mountedRef.current && pullSeqRef.current === seq) {
            setPullingId(null);
          }
        });
    },
    [grantRef, handleApiError, mountedRef, privateClient, renewSessionWindow, setCanRetryLoad, setErrorMessage, setViewerState]
  );

  const triggerRetryLoad = useCallback(() => {
    setRefreshSeq((n) => n + 1);
  }, []);

  const bumpPullSeq = useCallback(() => {
    pullSeqRef.current += 1;
    setPullingId(null);
  }, []);

  const removeIdsFromState = useCallback(
    (ids: readonly number[]) => {
      const idSet = new Set(ids);
      setItems((prev) => prev.filter((item) => !idSet.has(item.id)));
      setTotalCount((prev) => (prev === null ? null : Math.max(0, prev - idSet.size)));
      setNames((prev) => prev.filter((entry) => !idSet.has(entry.id)));
      setViewerState((prev) => {
        if (!prev) return null;
        const nextItems = prev.items.filter((item) => !idSet.has(item.id));
        if (nextItems.length === 0) return null;
        return {
          items: nextItems,
          initialIndex: Math.min(prev.initialIndex, nextItems.length - 1),
        };
      });
    },
    [setViewerState]
  );

  const resetBrowserUi = useCallback(() => {
    requestSeqRef.current += 1;
    pullSeqRef.current += 1;
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    pageRef.current = 0;
    hasNextPageRef.current = false;
    loadingPageRef.current = false;

    if (!mountedRef.current) return;

    setAlbums([]);
    setNames([]);
    setItems([]);
    setTotalCount(null);
    setHasNextPage(false);
    setListLoading(false);
    setSearchInput("");
    setDebouncedQuery("");
    setPullingId(null);
  }, [mountedRef]);

  const filteredNames = useMemo(() => {
    if (mediaFilter === "all") return names;
    return names.filter((entry) => entry.media_type === mediaFilter);
  }, [mediaFilter, names]);

  const sortedFilteredItems = useMemo(() => {
    const q = debouncedQuery.toLowerCase();
    const filtered = items.filter((item) => {
      if (mediaFilter !== "all" && item.media_type !== mediaFilter) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  }, [debouncedQuery, items, mediaFilter]);

  const timelineItems = useMemo<TimelineItem[]>(
    () =>
      sortedFilteredItems.map((item) => ({
        key: String(item.id),
        // Keep photoId non-null so PhotoTile does not draw the local-only upload badge.
        photoId: String(item.id),
        // Keep imageHash null so missing vault thumbs never fall back to port 8000 URLs.
        imageHash: null,
        type: item.media_type === "video" ? "video" : "image",
        aspectRatio: 1,
        dominantColor: null,
        thumbhash: null,
        localUri: null,
        directThumbUri:
          item.has_thumb && item.thumb_url ? mediaSource.resolveThumbUri(item.thumb_url) : null,
        day: item.created_at && item.created_at.length >= 10 ? item.created_at.slice(0, 10) : UNDATED_DAY,
      })),
    [mediaSource, sortedFilteredItems]
  );

  const displayCount = useItemSource
    ? !debouncedQuery && hasNextPage && totalCount !== null
      ? totalCount
      : sortedFilteredItems.length
    : filteredNames.length;

  return {
    scope,
    setScope,
    mediaFilter,
    setMediaFilter,
    browseMode,
    setBrowseMode,
    albums,
    searchInput,
    setSearchInput,
    debouncedQuery,
    listLoading,
    pullingId,
    inTrash,
    useItemSource,
    filteredNames,
    sortedFilteredItems,
    timelineItems,
    displayCount,
    handleTimelineEndReached,
    handlePullItem,
    triggerRetryLoad,
    bumpPullSeq,
    removeIdsFromState,
    resetBrowserUi,
  };
}
