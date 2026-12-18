import { z } from "zod";
import { PageFields } from "./common";
import type { ColorLabel, PickFilter } from "./photos";

/**
 * The library in one flat order (`GET /library/ordered/`, 1.6.0.25): the photos
 * the timeline shows, ordered by file size, video length or time instead of by
 * day, which no day-grouped list can do. It is the timeline's sorted view, not
 * a separate page: the same filters, one page at a time.
 *
 * A row is what a grid tile draws (its shape, its media kind, the poster and
 * HDR flags) plus what the list is ordered by: `size` (null for a file the scan
 * has not measured), `video_length`, and `time` with the `time_source` that
 * says whether it is the capture time, the file's modification time or when it
 * was imported (1.6.0.24).
 */
export const OrderedPhoto = z.object({
  id: z.string(),
  image_hash: z.string(),
  size: z.number().nullable(),
  video: z.boolean(),
  video_length: z.number().nullable(),
  type: z.enum(["image", "video", "motion_photo"]),
  aspect_ratio: z.number().nullable(),
  is_hdr: z.boolean(),
  animated_preview: z.boolean(),
  video_poster: z.boolean(),
  time: z.string().nullable(),
  time_source: z.enum(["exif", "modified", "added"]),
});
export type OrderedPhoto = z.infer<typeof OrderedPhoto>;

export const OrderedPhotoPage = z.object({ ...PageFields, results: z.array(OrderedPhoto) });
export type OrderedPhotoPage = z.infer<typeof OrderedPhotoPage>;

/** What a page of the flat list is ordered by and narrowed to. */
export type LibraryOrderQuery = {
  orderBy: "size" | "video_length" | "exif_timestamp";
  desc: boolean;
  media: "all" | "photos" | "videos";
  hideScreenshots: boolean;
  hideDocuments: boolean;
  favorite: boolean;
  minVideoSeconds?: number;
  minHeight?: number;
  colorLabel?: ColorLabel;
  pick?: PickFilter;
  page?: number;
};
