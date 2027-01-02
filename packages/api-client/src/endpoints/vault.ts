import * as S from "../schemas";
import { fetchAllPages } from "../transport/pages";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import {
  photoSelection,
  type SelectAllPhotos,
} from "./shared";

/* ---- private space ------------------------------------------------------ */

/**
 * The private space's own grant token, from the unlock call. Every vault call
 * but the status and passphrase ones carries it as `X-Vault-Token`; the server
 * re-checks it, the owner and its expiry on each request.
 */
const vaultHeaders = (token?: string): Record<string, string> =>
  token ? { "X-Vault-Token": token } : {};

/** Whether a passphrase is set and whether this client currently holds a grant. */
export async function fetchVaultStatus(
  client: ApiClient,
  token?: string,
): Promise<S.VaultStatus> {
  const res = await client.request<unknown>("/vault/status/", {
    method: "GET",
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultStatus, res, "vault status");
}

/** Set or replace the passphrase. Replacing it needs the current one and ends every grant. */
export async function setVaultPassphrase(
  client: ApiClient,
  data: { passphrase: string; current_passphrase?: string },
): Promise<S.VaultStatus> {
  const res = await client.post<unknown>("/vault/passphrase/", data);
  return parseResponse(S.VaultStatus, res, "vault passphrase");
}

/** Unlock with the passphrase or gesture; the answer's token opens the vault for a while. */
export async function unlockVault(
  client: ApiClient,
  credentials: string | { passphrase?: string; gesture?: number[] },
): Promise<S.VaultUnlock> {
  const payload =
    typeof credentials === "string" ? { passphrase: credentials } : credentials;
  const res = await client.post<unknown>("/vault/unlock/", payload);
  return parseResponse(S.VaultUnlock, res, "vault unlock");
}

/** Configure the vault's 3x3 gesture lock (requires an active unlock grant). */
export async function updateVaultGesture(
  client: ApiClient,
  data: {
    enabled?: boolean;
    gesture?: number[];
    default_unlock_method?: "passphrase" | "gesture";
    clear?: boolean;
  },
  token: string,
): Promise<S.VaultStatus> {
  const res = await client.request<unknown>("/vault/gesture/", {
    method: "POST",
    body: data,
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultStatus, res, "vault gesture");
}

/** Lock now; the grant this client holds stops working. */
export async function lockVault(client: ApiClient, token?: string): Promise<void> {
  await client.request<unknown>("/vault/lock/", {
    method: "POST",
    headers: vaultHeaders(token),
  });
}

/**
 * The vault's albums, every page (1.6.0.30: an album list longer than one page
 * was cut short). The grant goes with each page, not only the first.
 */
export async function fetchVaultAlbums(
  client: ApiClient,
  token: string,
): Promise<S.VaultAlbum[]> {
  const rows = await fetchAllPages(client, "/vault/albums/?page_size=200", {
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultAlbum.array(), rows, "vault albums");
}

export async function createVaultAlbum(
  client: ApiClient,
  title: string,
  token: string,
): Promise<S.VaultAlbum> {
  const res = await client.request<unknown>("/vault/albums/", {
    method: "POST",
    body: { title },
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultAlbum, res, "vault album");
}

function vaultListSuffix(options?: S.VaultListOptions): string {
  if (!options) return "";
  const parts: string[] = [];
  if (options.mediaType && options.mediaType !== "all") {
    parts.push(`media_type=${encodeURIComponent(options.mediaType)}`);
  }
  if (options.sort) {
    parts.push(`sort=${encodeURIComponent(options.sort)}`);
  }
  if (options.order) {
    parts.push(`order=${encodeURIComponent(options.order)}`);
  }
  return parts.length > 0 ? `&${parts.join("&")}` : "";
}

/** One album's items, every page (1.6.0.30). */
export async function fetchVaultAlbumItems(
  client: ApiClient,
  albumId: number,
  token: string,
  options?: S.VaultListOptions,
): Promise<S.VaultItem[]> {
  const rows = await fetchAllPages(
    client,
    `/vault/albums/${albumId}/items/?page_size=200${vaultListSuffix(options)}`,
    {
      headers: vaultHeaders(token),
    },
  );
  return parseResponse(S.VaultItem.array(), rows, "vault items");
}

/**
 * A random batch of the private space, one album or all of it, skipping the ids the page already
 * showed so the next batch is new. Trashed items are never drawn.
 */
export async function fetchVaultRoam(
  client: ApiClient,
  token: string,
  options: {
    albumId?: number | null;
    count?: number;
    videosOnly?: boolean;
    exclude?: readonly number[];
  } = {},
): Promise<S.VaultItem[]> {
  const res = await client.request<unknown>(
    `/vault/roam/${buildQuery({
      album_id: options.albumId ?? undefined,
      count: options.count,
      videos_only: options.videosOnly ? "true" : undefined,
      exclude: options.exclude,
    })}`,
    { method: "GET", headers: vaultHeaders(token) },
  );
  return parseResponse(S.VaultItem.array(), res, "vault roam");
}

/** Copy one file into the vault (optionally into one album and/or library folder). */
export async function uploadVaultItem(
  client: ApiClient,
  albumId: number | null,
  file: File,
  token: string,
  targetFolder?: string,
): Promise<S.VaultUpload> {
  const form = new FormData();
  form.append("file", file);
  if (targetFolder) form.append("target_folder", targetFolder);
  const url =
    albumId === null ? "/vault/items/" : `/vault/albums/${albumId}/items/`;
  const res = await client.request<unknown>(url, {
    method: "POST",
    body: form,
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultUpload, res, "vault upload");
}

/**
 * Move library photos into the private space (optionally into one album). Nothing is copied:
 * each item names the photo's file, and the photo leaves the library's lists.
 */
export async function importVaultPhotos(
  client: ApiClient,
  albumId: number | null,
  imageHashes: string[],
  token: string,
  selectAll?: SelectAllPhotos,
): Promise<S.VaultImportResult> {
  const selectionBody = photoSelection(imageHashes, selectAll);
  const body =
    albumId === null ? selectionBody : { album_id: albumId, ...selectionBody };
  const res = await client.request<unknown>("/vault/import/", {
    method: "POST",
    body,
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultImportResult, res, "vault import");
}

/** Pending background thumbnail generation count for the unlocked private space. */
export async function fetchVaultThumbStatus(
  client: ApiClient,
  token: string,
): Promise<S.VaultThumbStatus> {
  const res = await client.request<unknown>("/vault/thumbs/status/", {
    method: "GET",
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultThumbStatus, res, "vault thumb status");
}

/** Options for fetching a single page of vault items. */
export type VaultPageOptions = S.VaultListOptions & {
  page?: number;
  pageSize?: number;
  signal?: AbortSignal;
};

function vaultPageQuery(
  options?: VaultPageOptions,
  extra?: { trashed?: boolean },
): string {
  return buildQuery({
    trashed: extra?.trashed ? "true" : undefined,
    page_size: options?.pageSize ?? 200,
    page: options?.page ?? 1,
    media_type:
      options?.mediaType && options.mediaType !== "all"
        ? options.mediaType
        : undefined,
    sort: options?.sort,
    order: options?.order,
  });
}

/** One page of the private space's items across albums (no auto-follow of `next`). */
export async function fetchVaultItemsPage(
  client: ApiClient,
  token: string,
  options?: VaultPageOptions,
): Promise<S.VaultItemPage> {
  const res = await client.request<unknown>(
    `/vault/items/${vaultPageQuery(options)}`,
    {
      method: "GET",
      headers: vaultHeaders(token),
      signal: options?.signal,
    },
  );
  return parseResponse(S.VaultItemPage, res, "vault items page");
}

/** One page of items in a single vault album (no auto-follow of `next`). */
export async function fetchVaultAlbumItemsPage(
  client: ApiClient,
  albumId: number,
  token: string,
  options?: VaultPageOptions,
): Promise<S.VaultItemPage> {
  const res = await client.request<unknown>(
    `/vault/albums/${albumId}/items/${vaultPageQuery(options)}`,
    {
      method: "GET",
      headers: vaultHeaders(token),
      signal: options?.signal,
    },
  );
  return parseResponse(S.VaultItemPage, res, "vault album items page");
}

/** One page of items in the private space's trash (no auto-follow of `next`). */
export async function fetchVaultTrashedItemsPage(
  client: ApiClient,
  token: string,
  options?: VaultPageOptions,
): Promise<S.VaultItemPage> {
  const res = await client.request<unknown>(
    `/vault/items/${vaultPageQuery(options, { trashed: true })}`,
    {
      method: "GET",
      headers: vaultHeaders(token),
      signal: options?.signal,
    },
  );
  return parseResponse(S.VaultItemPage, res, "vault trashed items page");
}

/** Every item of the space, across albums: the "All" view, every page (1.6.0.30). */
export async function fetchVaultItems(
  client: ApiClient,
  token: string,
  options?: S.VaultListOptions,
): Promise<S.VaultItem[]> {
  const rows = await fetchAllPages(
    client,
    `/vault/items/?page_size=200${vaultListSuffix(options)}`,
    {
      headers: vaultHeaders(token),
    },
  );
  return parseResponse(S.VaultItem.array(), rows, "vault items");
}

/** Items in the private space's own trash, every page. */
export async function fetchVaultTrashedItems(
  client: ApiClient,
  token: string,
): Promise<S.VaultItem[]> {
  const rows = await fetchAllPages(
    client,
    "/vault/items/?trashed=true&page_size=200",
    {
      headers: vaultHeaders(token),
    },
  );
  return parseResponse(S.VaultItem.array(), rows, "vault trashed items");
}

/** Move vault items into or out of the private space's trash. */
export async function trashVaultItems(
  client: ApiClient,
  itemIds: number[],
  trashed: boolean,
  token: string,
): Promise<{ updated: number }> {
  return client.request<{ updated: number }>("/vault/items/trash/", {
    method: "POST",
    body: { item_ids: itemIds, trashed },
    headers: vaultHeaders(token),
  });
}

/** Move vault items back out to the main library. */
export async function moveOutVaultItems(
  client: ApiClient,
  itemIds: number[],
  token: string,
): Promise<{ moved: number }> {
  return client.request<{ moved: number }>("/vault/items/move-out/", {
    method: "POST",
    body: { item_ids: itemIds },
    headers: vaultHeaders(token),
  });
}

/** Permanently delete trashed vault items and their underlying files. */
export async function purgeVaultItems(
  client: ApiClient,
  itemIds: number[],
  token: string,
): Promise<{ purged: number }> {
  return client.request<{ purged: number }>("/vault/items/purge/", {
    method: "POST",
    body: { item_ids: itemIds },
    headers: vaultHeaders(token),
  });
}

/** Pure-text item name list & search without thumbnails or signed URLs. */
export async function fetchVaultNames(
  client: ApiClient,
  token: string,
  options: { query?: string; albumId?: number | null; signal?: AbortSignal } = {},
): Promise<S.VaultNameListResponse> {
  const params = new URLSearchParams();
  if (options.query?.trim()) params.set("q", options.query.trim());
  if (options.albumId !== undefined && options.albumId !== null) {
    params.set("album_id", String(options.albumId));
  }
  const suffix = params.toString();
  const res = await client.request<unknown>(
    `/vault/names/${suffix ? `?${suffix}` : ""}`,
    {
      headers: vaultHeaders(token),
      signal: options.signal,
    },
  );
  return parseResponse(S.VaultNameListResponse, res, "vault names");
}

/** Mint a single short-lived signed file URL on demand for one named vault item. */
export async function pullVaultItem(
  client: ApiClient,
  itemId: number,
  token: string,
): Promise<S.VaultItem> {
  const res = await client.request<unknown>(`/vault/items/${itemId}/pull/`, {
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultItem, res, "vault pull item");
}

/** Delete one item: its file and its still go with it. */
export async function deleteVaultItem(
  client: ApiClient,
  itemId: number,
  token: string,
): Promise<void> {
  await client.request<unknown>(`/vault/items/${itemId}/`, {
    method: "DELETE",
    headers: vaultHeaders(token),
  });
}

/** Delete an album and everything in it. */
export async function deleteVaultAlbum(
  client: ApiClient,
  albumId: number,
  token: string,
): Promise<void> {
  await client.request<unknown>(`/vault/albums/${albumId}/`, {
    method: "DELETE",
    headers: vaultHeaders(token),
  });
}

/** Detect exact and visual near-duplicates strictly inside the private space. */
export async function fetchVaultDuplicates(
  client: ApiClient,
  token: string,
  options: { threshold?: number; visual?: boolean } = {},
): Promise<S.VaultDuplicatesResponse> {
  const res = await client.request<unknown>(
    `/vault/duplicates/${buildQuery({
      threshold: options.threshold,
      visual: options.visual === false ? "false" : undefined,
    })}`,
    { method: "GET", headers: vaultHeaders(token) },
  );
  return parseResponse(S.VaultDuplicatesResponse, res, "vault duplicates");
}

/** Move redundant private-space duplicate items into the private trash. */
export async function resolveVaultDuplicates(
  client: ApiClient,
  token: string,
  trashIds: number[],
  keepId?: number | null,
): Promise<S.VaultDuplicatesResolveResponse> {
  const res = await client.request<unknown>("/vault/duplicates/resolve/", {
    method: "POST",
    body: {
      trash_ids: trashIds,
      ...(keepId !== undefined && keepId !== null ? { keep_id: keepId } : {}),
    },
    headers: vaultHeaders(token),
  });
  return parseResponse(
    S.VaultDuplicatesResolveResponse,
    res,
    "vault duplicates resolve",
  );
}

/** Detect candidate watermark regions on a private-space photo. */
export async function detectVaultItemWatermark(
  client: ApiClient,
  itemId: number,
  token: string,
): Promise<S.WatermarkDetectResponse> {
  const res = await client.request<unknown>(
    `/vault/items/${itemId}/watermark-detect/`,
    { method: "POST", body: {}, headers: vaultHeaders(token) },
  );
  return parseResponse(
    S.WatermarkDetectResponse,
    res,
    "vault watermark detect",
  );
}

/** Inpaint a private-space photo and optionally save a new standalone vault item. */
export async function removeVaultItemWatermark(
  client: ApiClient,
  itemId: number,
  token: string,
  payload: S.WatermarkRemoveRequest,
): Promise<S.VaultWatermarkRemoveResponse> {
  const res = await client.request<unknown>(
    `/vault/items/${itemId}/watermark-remove/`,
    { method: "POST", body: payload, headers: vaultHeaders(token) },
  );
  return parseResponse(
    S.VaultWatermarkRemoveResponse,
    res,
    "vault watermark remove",
  );
}

/** Ensure local ComfyUI is running for private-space AI restoration. */
export async function startVaultComfyUI(
  client: ApiClient,
  token: string,
): Promise<S.VaultComfyUIStartResponse> {
  const res = await client.request<unknown>(
    "/vault/ai-restore/comfyui/start/",
    { method: "POST", body: {}, headers: vaultHeaders(token) },
  );
  return parseResponse(S.VaultComfyUIStartResponse, res, "vault comfyui start");
}

/** Queue an isolated vault-only AI restoration job. */
export async function startVaultItemAIRestore(
  client: ApiClient,
  itemId: number,
  token: string,
  payload: {
    region?: { left: number; top: number; right: number; bottom: number };
    start_time?: number;
    resolution?: number;
    fps?: number;
    frames?: number;
    prompt?: string;
    negative_prompt?: string;
    seed?: number;
  },
): Promise<S.VaultAIRestoreStartResponse> {
  const res = await client.request<unknown>(
    `/vault/items/${itemId}/ai-restore/`,
    { method: "POST", body: payload, headers: vaultHeaders(token) },
  );
  return parseResponse(
    S.VaultAIRestoreStartResponse,
    res,
    "vault ai restore start",
  );
}

/** Poll status of an isolated vault-only AI restoration job. */
export async function fetchVaultAIRestoreJobStatus(
  client: ApiClient,
  jobId: string,
  token: string,
): Promise<S.VaultAIRestoreJobStatus> {
  const res = await client.request<unknown>(
    `/vault/ai-restore/jobs/${encodeURIComponent(jobId)}/`,
    { method: "GET", headers: vaultHeaders(token) },
  );
  return parseResponse(
    S.VaultAIRestoreJobStatus,
    res,
    "vault ai restore status",
  );
}

/** Search extracted OCR text strictly inside the private space. */
export async function fetchVaultOcr(
  client: ApiClient,
  token: string,
  options: {
    query?: string;
    albumId?: number | null;
    page?: number;
    pageSize?: number;
  } = {},
): Promise<S.VaultOcrListResponse> {
  const res = await client.request<unknown>(
    `/vault/ocr/${buildQuery({
      q: options.query?.trim() || undefined,
      album_id: options.albumId ?? undefined,
      page: options.page,
      page_size: options.pageSize,
    })}`,
    { method: "GET", headers: vaultHeaders(token) },
  );
  return parseResponse(S.VaultOcrListResponse, res, "vault ocr list");
}

/** Manually run local OCR inside the private space. */
export async function scanVaultOcr(
  client: ApiClient,
  token: string,
  options: {
    itemIds?: number[];
    albumId?: number | null;
    limit?: number;
    force?: boolean;
  } = {},
): Promise<S.VaultOcrScanResponse> {
  const res = await client.request<unknown>("/vault/ocr/scan/", {
    method: "POST",
    body: {
      item_ids: options.itemIds,
      album_id: options.albumId ?? undefined,
      limit: options.limit ?? 20,
      force: options.force ?? false,
    },
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultOcrScanResponse, res, "vault ocr scan");
}

/** List manual local AIGC review signals inside the private space. */
export async function fetchVaultReview(
  client: ApiClient,
  token: string,
  options: {
    status?: "pending" | "confirmed" | "ignored" | "all";
    minScore?: number;
    albumId?: number | null;
    page?: number;
    pageSize?: number;
  } = {},
): Promise<S.VaultReviewListResponse> {
  const res = await client.request<unknown>(
    `/vault/review/${buildQuery({
      status: options.status,
      min_score: options.minScore,
      album_id: options.albumId ?? undefined,
      page: options.page,
      page_size: options.pageSize,
    })}`,
    { method: "GET", headers: vaultHeaders(token) },
  );
  return parseResponse(S.VaultReviewListResponse, res, "vault review list");
}

/** Manually run local AIGC detection inside the private space. */
export async function scanVaultReview(
  client: ApiClient,
  token: string,
  options: {
    itemIds?: number[];
    albumId?: number | null;
    limit?: number;
    force?: boolean;
  } = {},
): Promise<S.VaultReviewScanResponse> {
  const res = await client.request<unknown>("/vault/review/scan/", {
    method: "POST",
    body: {
      item_ids: options.itemIds,
      album_id: options.albumId ?? undefined,
      limit: options.limit ?? 20,
      force: options.force ?? false,
    },
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultReviewScanResponse, res, "vault review scan");
}

/** Apply confirm/ignore/reset/trash action on private-space review items. */
export async function actionVaultReview(
  client: ApiClient,
  token: string,
  itemIds: number[],
  action: "confirm" | "ignore" | "reset" | "trash",
): Promise<S.VaultReviewActionResponse> {
  const res = await client.request<unknown>("/vault/review/action/", {
    method: "POST",
    body: { item_ids: itemIds, action },
    headers: vaultHeaders(token),
  });
  return parseResponse(S.VaultReviewActionResponse, res, "vault review action");
}
