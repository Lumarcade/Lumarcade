import type { LibraryOrderQuery, OrderedPhoto, PigPhoto } from "@librephotos/api-client";
import { endpoints, Media, photoGridKeys } from "@librephotos/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiClient } from "../api";
import { usePhotoPages } from "../photos/hooks/usePhotoPages";

/** What the flat list is ordered by: the timeline's sort, as the server names it. */
type LibraryOrderBy = "size" | "video_length" | "exif_timestamp";

/** The timeline filter the flat list is narrowed to, its four keys resolved. */
type LibraryOrderFilter = Readonly<{
  media: "all" | "photos" | "videos";
  hideScreenshots: boolean;
  hideDocuments: boolean;
  favorite: boolean;
}>;

export type LibraryOrderParams = Readonly<{
  orderBy: LibraryOrderBy;
  descending: boolean;
  filter: LibraryOrderFilter;
  page: number;
}>;

/** A grid tile that also carries the size the list is ordered by (1.6.0.28). */
type SizedPigPhoto = PigPhoto & { size: number };

/** The server's media kind in the grid's enum: every member named, no default. */
const MEDIA_KIND: Record<OrderedPhoto["type"], Media> = {
  image: Media.IMAGE,
  video: Media.VIDEO,
  motion_photo: Media.MOTION_PHOTO,
};

/**
 * A row as a grid tile. The row carries what a tile draws in the server's own
 * names (`aspect_ratio`, `is_hdr`, ...), and `date` only for a capture time: a
 * file's modification time or an import time is a real instant, and a tile
 * reads `date` as a wall clock, so it would date the tile wrong near midnight.
 * `size` rides along for the tile's badge: it is what the list sorts by.
 */
function toPigPhoto(row: OrderedPhoto): SizedPigPhoto {
  return {
    id: row.id,
    image_hash: row.image_hash,
    aspectRatio: row.aspect_ratio ?? 1,
    type: MEDIA_KIND[row.type],
    video_length: row.video_length === null ? undefined : String(row.video_length),
    date: row.time_source === "exif" ? row.time : null,
    is_hdr: row.is_hdr,
    animated_preview: row.animated_preview,
    video_poster: row.video_poster,
    archived: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    // A file the scan has not measured has no size; the tile's badge reads 0 as "not known".
    size: row.size ?? 0,
  };
}

/**
 * One page of the library in its flat order (1.6.0.25): the timeline's photos by
 * size, length or time, one page of 100 at a time, as the sorted library page
 * shows them. Filtering is the server's, so the page and select-all agree.
 */
export const useLibraryOrderQuery = (params: LibraryOrderParams, options: { skip?: boolean } = {}) =>
  useQuery({
    queryKey: photoGridKeys.libraryOrder({
      orderBy: params.orderBy,
      desc: params.descending,
      media: params.filter.media,
      hideScreenshots: params.filter.hideScreenshots,
      hideDocuments: params.filter.hideDocuments,
      favorite: params.filter.favorite,
      page: params.page,
    }),
    queryFn: async () => {
      const page = await endpoints.fetchOrderedLibrary(apiClient, {
        orderBy: params.orderBy,
        desc: params.descending,
        media: params.filter.media,
        hideScreenshots: params.filter.hideScreenshots,
        hideDocuments: params.filter.hideDocuments,
        favorite: params.filter.favorite,
        page: params.page,
      });
      return { count: page.count, results: page.results.map(toPigPhoto) };
    },
    placeholderData: keepPreviousData,
    enabled: !options.skip,
  });

export function useOrderedLibraryPages(pages: readonly number[], filter: Omit<LibraryOrderQuery, "page">) {
  return usePhotoPages(pages, page => ({
    queryKey: photoGridKeys.libraryOrder({ ...filter, page }),
    queryFn: async () => {
      const result = await endpoints.fetchOrderedLibrary(apiClient, { ...filter, page });
      return { count: result.count, results: result.results.map(toPigPhoto) };
    },
  }));
}
