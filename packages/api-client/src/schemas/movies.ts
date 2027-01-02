import { z } from "zod";

export const MovieSubtitle = z.object({
  index: z.number(),
  label: z.string(),
  ext: z.string(),
});
export type MovieSubtitle = z.infer<typeof MovieSubtitle>;

export const MovieItem = z.object({
  id: z.number(),
  title: z.string(),
  rel_dir: z.string(),
  file_name: z.string(),
  duration_sec: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  file_size: z.number(),
  has_poster: z.boolean(),
  subtitles: MovieSubtitle.array(),
  tmdb_id: z.number().nullable(),
  overview: z.string(),
  rating: z.number().nullable(),
  release_year: z.number().nullable(),
  genres: z.string().array(),
  position_sec: z.number(),
  last_watched_at: z.string().nullable(),
});
export type MovieItem = z.infer<typeof MovieItem>;

export const MovieListResponse = z.object({
  items: MovieItem.array(),
  continue_watching: MovieItem.array(),
  folders: z.string().array(),
  years: z.number().array(),
  genres: z.string().array(),
  total: z.number(),
  page: z.number().optional(),
  page_size: z.number().optional(),
  has_more: z.boolean().optional(),
});
export type MovieListResponse = z.infer<typeof MovieListResponse>;

export const MovieConfig = z.object({
  root_path: z.string(),
  has_tmdb_key: z.boolean(),
  tmdb_enabled: z.boolean(),
  last_scanned_at: z.string().nullable(),
});
export type MovieConfig = z.infer<typeof MovieConfig>;

export const MovieConfigPatch = z.object({
  root_path: z.string().optional(),
  tmdb_api_key: z.string().optional(),
  tmdb_enabled: z.boolean().optional(),
});
export type MovieConfigPatch = z.infer<typeof MovieConfigPatch>;

export const MovieScanResponse = z.object({
  scanned: z.number(),
  added: z.number(),
  updated: z.number(),
  removed: z.number(),
  error: z.string().optional(),
  incomplete: z.boolean().optional(),
  skipped_prune: z.boolean().optional(),
  walk_error_count: z.number().optional(),
  walk_errors: z.string().array().optional(),
});
export type MovieScanResponse = z.infer<typeof MovieScanResponse>;

export const MovieScrapeResponse = z.object({
  scraped: z.number(),
  skipped: z.number(),
  configured: z.boolean(),
});
export type MovieScrapeResponse = z.infer<typeof MovieScrapeResponse>;

export const MovieProgressResponse = z.object({
  id: z.number(),
  position_sec: z.number(),
  duration_sec: z.number(),
});
export type MovieProgressResponse = z.infer<typeof MovieProgressResponse>;
