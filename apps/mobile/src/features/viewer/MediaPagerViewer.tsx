import { memo, useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { View, useWindowDimensions } from "react-native";
import { FlashList, type FlashListRef, type ListRenderItem } from "@shopify/flash-list";
import { Image } from "expo-image";
import { ZoomableImage } from "./ZoomableImage";
import { VideoSlide } from "./VideoSlide";

export const MEDIA_PAGER_VIEWABILITY = { itemVisiblePercentThreshold: 60 };

export type MediaPagerItem = {
  key: string;
  uri?: string | null;
  posterUri?: string | null;
  type?: string | null;
};

export type MediaPagerViewerProps<T extends { key: string }> = {
  items: readonly T[];
  initialIndex?: number;
  activeIndex?: number;
  cachePolicy?: "disk" | "none";
  disablePrefetch?: boolean;
  prefetchEnabled?: boolean;
  headers?: Record<string, string>;
  listRef?: RefObject<FlashListRef<T> | null>;
  listKey?: string;
  testID?: string;
  onIndexChange?: (index: number, item: T | undefined) => void;
  onContentSizeChange?: (contentWidth: number, contentHeight: number) => void;
  onTap?: (item: T) => void;
  onDismiss?: () => void;
  onZoomChange?: (item: T, zoomed: boolean) => void;
  extraData?: unknown;
  getPrefetchUri?: (item: T) => string | null;
  getMedia?: (
    item: T,
    info?: { index: number; isActive: boolean }
  ) => { uri: string | null; posterUri?: string | null; isVideo: boolean };
  renderItem?: ListRenderItem<T>;
};

type MediaPagerSlideProps = {
  itemKey: string;
  uri: string | null;
  posterUri: string | null;
  isVideo: boolean;
  isActive: boolean;
  isNearActive: boolean;
  headers: Record<string, string>;
  cachePolicy: "disk" | "none";
  width: number;
  height: number;
  onTap: () => void;
  onDismiss?: () => void;
  onZoomChange?: (zoomed: boolean) => void;
};

const MediaPagerSlide = memo(function MediaPagerSlide({
  itemKey,
  uri,
  posterUri,
  isVideo,
  isActive,
  isNearActive,
  headers,
  cachePolicy,
  width,
  height,
  onTap,
  onDismiss,
  onZoomChange,
}: MediaPagerSlideProps) {
  const imageSource = useMemo(
    () => (uri ? { uri, headers } : { uri: "" }),
    [headers, uri]
  );
  const imagePlaceholder = useMemo(
    () => (posterUri ? { uri: posterUri, headers } : undefined),
    [headers, posterUri]
  );

  if (!isNearActive) {
    return (
      <View
        testID={`viewer-placeholder-${itemKey}`}
        style={{ width, height, backgroundColor: "#000000" }}
      />
    );
  }

  if (isVideo && uri) {
    return (
      <VideoSlide
        testID={`viewer-video-${itemKey}`}
        uri={uri}
        posterUri={posterUri}
        headers={headers}
        cachePolicy={cachePolicy}
        width={width}
        height={height}
        active={isActive}
        onTap={onTap}
      />
    );
  }

  return (
    <ZoomableImage
      testID={`viewer-image-${itemKey}`}
      resetKey={itemKey}
      active={isActive}
      width={width}
      height={height}
      cachePolicy={cachePolicy}
      source={imageSource}
      placeholder={imagePlaceholder}
      onTap={onTap}
      onDismiss={onDismiss}
      onZoomChange={isActive ? onZoomChange : undefined}
    />
  );
});

const EMPTY_HEADERS: Record<string, string> = {};

/**
 * Stateless reusable horizontal media pager shared by main library (port 8000)
 * and private space (port 8001). Honors `cachePolicy="none"` and
 * `disablePrefetch` strictly so private media never warms disk cache.
 */
export function MediaPagerViewer<T extends { key: string }>({
  items,
  initialIndex = 0,
  activeIndex,
  cachePolicy = "disk",
  disablePrefetch = false,
  prefetchEnabled = true,
  headers = EMPTY_HEADERS,
  listRef,
  listKey,
  testID = "viewer-pager",
  onIndexChange,
  onContentSizeChange,
  onTap,
  onDismiss,
  onZoomChange,
  extraData,
  getPrefetchUri,
  getMedia,
  renderItem,
}: MediaPagerViewerProps<T>) {
  const { width, height } = useWindowDimensions();
  const effectiveIndex = activeIndex ?? initialIndex;
  const safeEffectiveIndex = items.length > 0 ? Math.max(0, Math.min(items.length - 1, effectiveIndex)) : 0;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const getMediaRef = useRef(getMedia);
  getMediaRef.current = getMedia;

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: { key?: string | number | null; index?: number | null }[] }) => {
      const first = viewableItems[0];
      if (typeof first?.index === "number") {
        onIndexChangeRef.current?.(first.index, itemsRef.current[first.index]);
      } else if (typeof first?.key === "string") {
        const idx = itemsRef.current.findIndex((item) => item.key === first.key);
        if (idx >= 0) onIndexChangeRef.current?.(idx, itemsRef.current[idx]);
      }
    }
  ).current;

  useEffect(() => {
    if (disablePrefetch || cachePolicy === "none" || !prefetchEnabled || !getPrefetchUri) return;
    if (safeEffectiveIndex < 0 || safeEffectiveIndex >= items.length) return;
    const urls = [safeEffectiveIndex - 2, safeEffectiveIndex - 1, safeEffectiveIndex + 1, safeEffectiveIndex + 2].flatMap((i) => {
      const entry = items[i];
      if (!entry) return [];
      const uri = getPrefetchUri(entry);
      return uri ? [uri] : [];
    });
    if (urls.length === 0) return;
    void Image.prefetch?.(urls, { cachePolicy, headers });
  }, [cachePolicy, disablePrefetch, getPrefetchUri, headers, items, prefetchEnabled, safeEffectiveIndex]);

  const stableKeyExtractor = useCallback((item: T) => item.key, []);

  const handleDismiss = useCallback(() => {
    onDismissRef.current?.();
  }, []);

  const tapCallbacksRef = useRef(new Map<string, () => void>());
  const zoomCallbacksRef = useRef(new Map<string, (zoomed: boolean) => void>());

  const getTapHandler = useCallback((item: T) => {
    let fn = tapCallbacksRef.current.get(item.key);
    if (!fn) {
      const key = item.key;
      fn = () => {
        const latest = itemsRef.current.find((entry) => entry.key === key) ?? item;
        onTapRef.current?.(latest);
      };
      tapCallbacksRef.current.set(item.key, fn);
    }
    return fn;
  }, []);

  const getZoomHandler = useCallback((item: T) => {
    let fn = zoomCallbacksRef.current.get(item.key);
    if (!fn) {
      const key = item.key;
      fn = (zoomed: boolean) => {
        const latest = itemsRef.current.find((entry) => entry.key === key) ?? item;
        onZoomChangeRef.current?.(latest, zoomed);
      };
      zoomCallbacksRef.current.set(item.key, fn);
    }
    return fn;
  }, []);

  const defaultRenderItem = useCallback<ListRenderItem<T>>(
    ({ item, index }) => {
      const isActive = index === safeEffectiveIndex;
      const isNearActive = Math.abs(index - safeEffectiveIndex) <= 1;
      const media = !isNearActive
        ? { uri: null, posterUri: null, isVideo: false }
        : getMediaRef.current
          ? getMediaRef.current(item, { index, isActive })
          : {
              uri: (item as MediaPagerItem).uri ?? null,
              posterUri: (item as MediaPagerItem).posterUri ?? null,
              isVideo: (item as MediaPagerItem).type === "video",
            };

      return (
        <MediaPagerSlide
          itemKey={item.key}
          uri={media.uri}
          posterUri={media.posterUri ?? null}
          isVideo={media.isVideo}
          isActive={isActive}
          isNearActive={isNearActive}
          headers={headers}
          cachePolicy={cachePolicy}
          width={width}
          height={height}
          onTap={getTapHandler(item)}
          onDismiss={onDismiss ? handleDismiss : undefined}
          onZoomChange={onZoomChange ? getZoomHandler(item) : undefined}
        />
      );
    },
    [cachePolicy, getTapHandler, getZoomHandler, handleDismiss, headers, height, onDismiss, onZoomChange, safeEffectiveIndex, width]
  );

  const data = useMemo(() => [...items], [items]);
  const pagerExtraData = useMemo(
    () => ({ effectiveIndex: safeEffectiveIndex, extraData }),
    [extraData, safeEffectiveIndex]
  );

  return (
    <FlashList
      ref={listRef}
      key={listKey}
      testID={testID}
      data={data}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      initialScrollIndex={initialIndex}
      keyExtractor={stableKeyExtractor}
      extraData={pagerExtraData}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={MEDIA_PAGER_VIEWABILITY}
      onContentSizeChange={onContentSizeChange}
      renderItem={renderItem ?? defaultRenderItem}
    />
  );
}
