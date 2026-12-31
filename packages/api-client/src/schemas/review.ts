import { z } from "zod";

export const AigcStatusSchema = z.enum(["pending", "confirmed", "ignored"]);
export type AigcStatus = z.infer<typeof AigcStatusSchema>;

export const NsfwStatusSchema = z.enum(["pending", "ignored", "moved_to_vault"]);
export type NsfwStatus = z.infer<typeof NsfwStatusSchema>;

export const ReviewItem = z.object({
  image_hash: z.string(),
  video: z.boolean(),
  taken_at: z.string().nullable(),
  aigc_score: z.number().nullable(),
  aigc_source: z.string(),
  aigc_peak_frame_score: z.number().nullable(),
  aigc_status: z.string(),
  nsfw_score: z.number().nullable(),
  nsfw_status: z.string(),
});
export type ReviewItem = z.infer<typeof ReviewItem>;

export const ReviewListResponse = z.object({
  items: ReviewItem.array(),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
  has_more: z.boolean(),
});
export type ReviewListResponse = z.infer<typeof ReviewListResponse>;

export const AigcReviewAction = z.enum(["ignore", "confirm", "reset", "move_to_vault", "trash"]);
export type AigcReviewAction = z.infer<typeof AigcReviewAction>;

export const NsfwReviewAction = z.enum(["ignore", "reset", "move_to_vault"]);
export type NsfwReviewAction = z.infer<typeof NsfwReviewAction>;

export const ReviewActionResponse = z.object({
  updated: z.number(),
  action: z.string().optional(),
});
export type ReviewActionResponse = z.infer<typeof ReviewActionResponse>;

export const ReviewSettings = z.object({
  nsfw_auto_vault_enabled: z.boolean(),
  nsfw_auto_vault_threshold: z.number(),
  auto_detect_enabled: z.boolean(),
  aigc_model_installed: z.boolean(),
  nsfw_model_installed: z.boolean(),
});
export type ReviewSettings = z.infer<typeof ReviewSettings>;

export const ReviewSettingsPatch = z.object({
  nsfw_auto_vault_enabled: z.boolean().optional(),
  auto_detect_enabled: z.boolean().optional(),
});
export type ReviewSettingsPatch = z.infer<typeof ReviewSettingsPatch>;
