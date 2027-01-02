import { z } from "zod";
import { IntegerId, PageFields } from "./common";

/**
 * The private space: albums and items that live outside the library and open
 * only with the space's own passphrase. Responses come from `/api/vault/…`;
 * every one except the status and passphrase calls needs the grant token from
 * the unlock call in the `X-Vault-Token` header.
 */

export const VaultStatus = z.object({
  has_passphrase: z.boolean(),
  unlocked: z.boolean(),
  // When the current grant ends; null while locked.
  expires_at: z.string().nullable(),
  has_gesture: z.boolean().optional().default(false),
  gesture_enabled: z.boolean().optional().default(false),
  default_unlock_method: z.enum(["passphrase", "gesture"]).optional().default("passphrase"),
});
export type VaultStatus = z.infer<typeof VaultStatus>;

export const VaultUnlock = z.object({
  token: z.string(),
  expires_at: z.string(),
  unlocked: z.boolean().optional(),
});
export type VaultUnlock = z.infer<typeof VaultUnlock>;

export const VaultAlbum = z.object({
  id: IntegerId,
  title: z.string(),
  item_count: z.number(),
  created_at: z.string(),
});
export type VaultAlbum = z.infer<typeof VaultAlbum>;

/** A string, not the photo/video union: a newer server may send another kind. */
export const VaultItem = z.object({
  id: IntegerId,
  album_id: IntegerId.nullable(),
  name: z.string(),
  media_type: z.string(),
  size: z.number(),
  created_at: z.string(),
  trashed_at: z.string().nullable().optional(),
  has_library_photo: z.boolean().optional(),
  // The grid draws the still, the viewer plays the file (1.6.0.27). Both
  // addresses are signed and expire, so an <img>/<video> needs no header;
  // `thumb_url` is null for a file nothing could read a still from.
  has_thumb: z.boolean(),
  thumb_url: z.string().nullable(),
  file_url: z.string(),
  duration_seconds: z.number().nullable().optional(),
});
export type VaultItem = z.infer<typeof VaultItem>;

export type VaultMediaFilter = "all" | "photo" | "video";
export type VaultSortField = "created_at" | "size" | "duration";
export type VaultSortOrder = "asc" | "desc";
export type VaultListOptions = {
  mediaType?: VaultMediaFilter;
  sort?: VaultSortField;
  order?: VaultSortOrder;
};

export const VaultAlbumPage = z.object({ ...PageFields, results: z.array(VaultAlbum) });
export type VaultAlbumPage = z.infer<typeof VaultAlbumPage>;

export const VaultItemPage = z.object({ ...PageFields, results: z.array(VaultItem) });
export type VaultItemPage = z.infer<typeof VaultItemPage>;

export const VaultUpload = z.object({ item: VaultItem });
export type VaultUpload = z.infer<typeof VaultUpload>;

export const VaultImportResult = z.object({
  imported: z.number(),
  skipped: z.array(z.string()),
  queued_thumbs: z.number().optional(),
});
export type VaultImportResult = z.infer<typeof VaultImportResult>;

export const VaultThumbStatus = z.object({
  pending: z.number(),
});
export type VaultThumbStatus = z.infer<typeof VaultThumbStatus>;

export const VaultNameEntry = z.object({
  id: IntegerId,
  album_id: IntegerId.nullable(),
  name: z.string(),
  media_type: z.string(),
  size: z.number(),
  created_at: z.string(),
  has_library_photo: z.boolean().optional(),
});
export type VaultNameEntry = z.infer<typeof VaultNameEntry>;

export const VaultNameListResponse = z.object({
  count: z.number(),
  results: z.array(VaultNameEntry),
});
export type VaultNameListResponse = z.infer<typeof VaultNameListResponse>;

export const VaultDuplicateGroup = z.object({
  group_id: z.string(),
  match_type: z.enum(["exact", "visual"]),
  recommended_keep_id: IntegerId,
  items: z.array(VaultItem),
  total_size: z.number(),
  reclaimable_size: z.number(),
});
export type VaultDuplicateGroup = z.infer<typeof VaultDuplicateGroup>;

export const VaultDuplicatesResponse = z.object({
  groups: z.array(VaultDuplicateGroup),
  total_groups: z.number(),
  total_reclaimable_size: z.number(),
  scanning: z.boolean().optional(),
  scanned_count: z.number().optional(),
  total_candidates: z.number().optional(),
});
export type VaultDuplicatesResponse = z.infer<typeof VaultDuplicatesResponse>;

export const VaultDuplicatesResolveResponse = z.object({
  trashed: z.number(),
});
export type VaultDuplicatesResolveResponse = z.infer<typeof VaultDuplicatesResolveResponse>;

export const VaultWatermarkRemoveResponse = z.object({
  preview_data_url: z.string(),
  engine_used: z.enum(["lama_onnx", "opencv_fast"]),
  lama_installed: z.boolean(),
  fallback_reason: z.string().nullable(),
  saved: z.boolean(),
  new_item: VaultItem.nullable().optional(),
});
export type VaultWatermarkRemoveResponse = z.infer<typeof VaultWatermarkRemoveResponse>;

export const VaultAIRestoreStartResponse = z.object({
  job_id: z.string(),
});
export type VaultAIRestoreStartResponse = z.infer<typeof VaultAIRestoreStartResponse>;

export const VaultAIRestoreJobStatus = z.object({
  job_id: z.string(),
  item_id: IntegerId,
  finished: z.boolean(),
  failed: z.boolean(),
  cancelled: z.boolean(),
  progress_current: z.number(),
  progress_target: z.number(),
  progress_step: z.string().nullable(),
  result: z.record(z.string(), z.unknown()),
  error: z.string().nullable(),
});
export type VaultAIRestoreJobStatus = z.infer<typeof VaultAIRestoreJobStatus>;

export const VaultComfyUIStartResponse = z.object({
  ready: z.boolean(),
  can_auto_start: z.boolean(),
  managed_running: z.boolean(),
  error: z.string().optional(),
});
export type VaultComfyUIStartResponse = z.infer<typeof VaultComfyUIStartResponse>;

export const VaultOcrEntry = z.object({
  item: VaultItem,
  snippet: z.string(),
  scanned_at: z.string().nullable(),
});
export type VaultOcrEntry = z.infer<typeof VaultOcrEntry>;

export const VaultOcrListResponse = z.object({
  items: z.array(VaultOcrEntry),
  total: z.number(),
  scanned_count: z.number(),
  unscanned_count: z.number(),
  has_more: z.boolean(),
});
export type VaultOcrListResponse = z.infer<typeof VaultOcrListResponse>;

export const VaultOcrScanResponse = z.object({
  scanned: z.number(),
  errors: z.number(),
  remaining: z.number(),
  total_scanned: z.number(),
});
export type VaultOcrScanResponse = z.infer<typeof VaultOcrScanResponse>;

export const VaultReviewEntry = z.object({
  item: VaultItem,
  aigc_score: z.number(),
  aigc_source: z.string(),
  aigc_status: z.enum(["pending", "confirmed", "ignored"]),
  scanned_at: z.string().nullable(),
});
export type VaultReviewEntry = z.infer<typeof VaultReviewEntry>;

export const VaultReviewListResponse = z.object({
  items: z.array(VaultReviewEntry),
  total: z.number(),
  unscanned_count: z.number(),
  aigc_model_installed: z.boolean(),
  has_more: z.boolean(),
});
export type VaultReviewListResponse = z.infer<typeof VaultReviewListResponse>;

export const VaultReviewScanResponse = z.object({
  scanned: z.number(),
  errors: z.number(),
  remaining: z.number(),
  aigc_model_installed: z.boolean(),
});
export type VaultReviewScanResponse = z.infer<typeof VaultReviewScanResponse>;

export const VaultReviewActionResponse = z.object({
  updated: z.number(),
  action: z.string(),
});
export type VaultReviewActionResponse = z.infer<typeof VaultReviewActionResponse>;
