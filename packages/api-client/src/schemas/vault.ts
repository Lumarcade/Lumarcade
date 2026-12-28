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
});
export type VaultItem = z.infer<typeof VaultItem>;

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
