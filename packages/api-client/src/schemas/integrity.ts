import { z } from "zod";

/** Why the integrity report names a photo. */
export const IntegrityReason = z.enum(["missing_file", "missing_thumbnail", "missing_metadata", "unprobed_video"]);
export type IntegrityReason = z.infer<typeof IntegrityReason>;

/** One photo the integrity report names. */
export const IntegrityEntry = z.object({
  image_hash: z.string(),
  path: z.string().nullable(),
  video: z.boolean(),
  reasons: z.array(IntegrityReason),
});
export type IntegrityEntry = z.infer<typeof IntegrityEntry>;

/** `GET /integrity/` (1.6.0.41): what is missing from the requester's library. */
export const IntegrityReport = z.object({
  total: z.number(),
  videos: z.number(),
  trashed: z.number(),
  hidden: z.number(),
  no_file: z.number(),
  no_thumbnail: z.number(),
  no_metadata: z.number(),
  unprobed_videos: z.number(),
  broken: z.number(),
  entries: z.array(IntegrityEntry),
  listed_limit: z.number(),
});
export type IntegrityReport = z.infer<typeof IntegrityReport>;

export const VideoDateResult = z.object({
  available: z.number(),
  updated: z.number(),
  skipped: z.number(),
});
export type VideoDateResult = z.infer<typeof VideoDateResult>;

export const OcrDrawerPage = z.object({
  items: z.array(z.object({ image_hash: z.string(), snippet: z.string() })),
  has_more: z.boolean(),
});
export type OcrDrawerPage = z.infer<typeof OcrDrawerPage>;

export const SimilarPage = z.object({
  status: z.enum(["no_vector", "empty", "ok"]),
  items: z.array(z.object({ image_hash: z.string(), date: z.string().nullable(), score: z.number() })),
});
export type SimilarPage = z.infer<typeof SimilarPage>;

export const SmartPickResult = z.object({
  best: z.string(),
  members: z.array(z.string()),
  reasons: z.array(z.enum(["sharp", "portrait", "open", "straight", "overall", "tie"])),
  enhanced: z.boolean(),
});
export type SmartPickResult = z.infer<typeof SmartPickResult>;

export const CleanupPage = z.object({
  next_cursor: z.string().nullable().optional(),
  items: z.array(z.object({ image_hash: z.string(), video: z.boolean() })),
});
export const EventRecaps = z.array(z.object({
  id: z.number(),
  date: z.string(),
  town: z.string(),
  cover: z.string(),
  hashes: z.array(z.string()),
  total: z.number(),
}));
export type EventRecaps = z.infer<typeof EventRecaps>;

export const StoryDraft = z.object({
  title: z.string(),
  total_days: z.number(),
  places: z.array(z.string()),
  days: z.array(z.object({
    date: z.string().nullable(),
    items: z.array(z.object({
      image_hash: z.string(),
      filename: z.string(),
      place: z.string(),
      time: z.string(),
      caption: z.string(),
    })),
  })),
});
export type StoryDraft = z.infer<typeof StoryDraft>;

export type CleanupPage = z.infer<typeof CleanupPage>;

export const BlindBoxItem = z.object({
  id: z.string(),
  image_hash: z.string(),
  video: z.boolean(),
  taken: z.string().nullable(),
  place: z.string(),
  favorite: z.boolean(),
});
export type BlindBoxItem = z.infer<typeof BlindBoxItem>;

export const BlindBoxResponse = z.object({
  exhausted: z.boolean().optional(),
  item: BlindBoxItem.nullable(),
  remaining: z.number(),
});
export type BlindBoxResponse = z.infer<typeof BlindBoxResponse>;

export const YearCompareMode = z.enum(["auto", "date", "person", "place"]);
export type YearCompareMode = z.infer<typeof YearCompareMode>;

export const YearComparePhoto = z.object({
  id: z.string(),
  image_hash: z.string(),
  video: z.boolean(),
  taken: z.string(),
  year: z.number(),
  place: z.string(),
});
export type YearComparePhoto = z.infer<typeof YearComparePhoto>;

export const YearComparePair = z.object({
  pair_key: z.string(),
  reason: z.enum(["same_day", "same_season", "same_person", "same_place"]),
  label: z.string(),
  year_gap: z.number(),
  before: YearComparePhoto,
  after: YearComparePhoto,
});
export type YearComparePair = z.infer<typeof YearComparePair>;

export const YearCompareResponse = z.object({
  pair: YearComparePair.nullable(),
  remaining: z.number(),
});
export type YearCompareResponse = z.infer<typeof YearCompareResponse>;
