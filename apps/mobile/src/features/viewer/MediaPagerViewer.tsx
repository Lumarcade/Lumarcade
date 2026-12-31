import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { useWindowDimensions } from "react-native";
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
  getPrefetchUri?: (item: T) => string | null;
  getMedia?: (item: T) => { uri: string | null; posterUri?: string | null; isVideo: boolean };
  renderItem?: ListRenderItem<T>;
};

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
  headers = {},
  listRef,
  listKey,
  testID = "viewer-pager",
  onIndexChange,
  onContentSizeChange,
  onTap,
  onDismiss,
  getPrefetchUri,
  getMedia,
  renderItem,
}: MediaPagerViewerProps<T>) {
  const { width, height } = useWindowDimensions();
  const effectiveIndex = activeIndex ?? initialIndex;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;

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
    if (effectiveIndex < 0 || effectiveIndex >= items.length) return;
    const urls = [effectiveIndex - 2, effectiveIndex - 1, effectiveIndex + 1, effectiveIndex + 2].flatMap((i) => {
      const entry = items[i];
      if (!entry) return [];
      const uri = getPrefetchUri(entry);
      return uri ? [uri] : [];
    });
    if (urls.length === 0) return;
    void Image.prefetch?.(urls, { cachePolicy, headers });
  }, [cachePolicy, disablePrefetch, effectiveIndex, getPrefetchUri, headers, items, prefetchEnabled]);

  const defaultRenderItem = useCallback<ListRenderItem<T>>(
    ({ item, index }) => {
      const media = getMedia
        ? getMedia(item)
        : {
            uri: (item as MediaPagerItem).uri ?? null,
            posterUri: (item as MediaPagerItem).posterUri ?? null,
            isVideo: (item as MediaPagerItem).type === "video",
          };
      const isActive = index === effectiveIndex;
      if (media.isVideo && media.uri) {
        return (
          <VideoSlide
            testID={`viewer-video-${item.key}`}
            uri={media.uri}
            posterUri={media.posterUri ?? null}
            headers={headers}
            cachePolicy={cachePolicy}
            width={width}
            height={height}
            active={isActive}
            onTap={() => onTap?.(item)}
          />
        );
      }
      return (
        <ZoomableImage
          testID={`viewer-image-${item.key}`}
          width={width}
          height={height}
          cachePolicy={cachePolicy}
          source={media.uri ? { uri: media.uri, headers } : { uri: "" }}
          placeholder={media.posterUri ? { uri: media.posterUri, headers } : undefined}
          onTap={() => onTap?.(item)}
          onDismiss={onDismiss}
        />
      );
    },
    [cachePolicy, effectiveIndex, getMedia, headers, height, onDismiss, onTap, width]
  );

  const data = useMemo(() => [...items], [items]);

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
      keyExtractor={(item) => item.key}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={MEDIA_PAGER_VIEWABILITY}
      onContentSizeChange={onContentSizeChange}
      renderItem={renderItem ?? defaultRenderItem}
    />
  );
}
