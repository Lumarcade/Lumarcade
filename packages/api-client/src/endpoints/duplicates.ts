import * as S from "../schemas";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import { triggerJob } from "./shared";

/* ---- stacks (bursts, brackets, manual groups) ---------------------------- */

export type StackListParams = {
  page?: number;
  pageSize?: number;
  stackType?: string;
  ordering?: string;
};

/** One page of stacks (only those with at least two photos), newest first. */
export async function fetchStacks(
  client: ApiClient,
  params: StackListParams = {},
): Promise<S.PhotoStackListResponse> {
  const query = buildQuery({
    page: params.page || undefined,
    page_size: params.pageSize || undefined,
    stack_type: params.stackType,
    ordering: params.ordering,
  });
  const res = await client.get<unknown>(`/stacks${query}`);
  return parseResponse(S.PhotoStackListResponse, res, "stacks list");
}

/** One stack with all its photos. */
export async function fetchStack(
  client: ApiClient,
  stackId: string,
): Promise<S.PhotoStack> {
  const res = await client.get<unknown>(`/stacks/${stackId}/`);
  return parseResponse(S.PhotoStack, res, "stack details");
}

export async function fetchStackStats(
  client: ApiClient,
): Promise<S.PhotoStackStats> {
  const res = await client.get<unknown>("/stacks/stats/");
  return parseResponse(S.PhotoStackStats, res, "stack stats");
}

/** Take photos out of a stack; a stack left with fewer than two photos is deleted. */
export async function removePhotosFromStack(
  client: ApiClient,
  stackId: string,
  photoHashes: string[],
): Promise<S.RemoveFromStackResponse> {
  const res = await client.post<unknown>(`/stacks/${stackId}/remove/`, {
    photo_hashes: photoHashes,
  });
  return parseResponse(S.RemoveFromStackResponse, res, "remove from stack");
}

/** Merge every manual stack that holds one of the photos into one. */
export async function mergeStacks(
  client: ApiClient,
  photoHashes: string[],
): Promise<S.MergeStacksResponse> {
  const res = await client.post<unknown>("/stacks/merge/", {
    photo_hashes: photoHashes,
  });
  return parseResponse(S.MergeStacksResponse, res, "merge stacks");
}

/** Put photos (at least two) in a manual stack: the one a photo is already in, or a new one. */
export async function createManualStack(
  client: ApiClient,
  photoHashes: string[],
): Promise<S.CreateManualStackResponse> {
  const res = await client.post<unknown>("/stacks/manual/", {
    photo_hashes: photoHashes,
  });
  return parseResponse(S.CreateManualStackResponse, res, "create manual stack");
}

/** Delete a stack; its photos stay. */
export async function deleteStack(
  client: ApiClient,
  stackId: string,
): Promise<S.UnlinkGroupResponse> {
  const res = await client.delete<unknown>(`/stacks/${stackId}/`);
  return parseResponse(S.UnlinkGroupResponse, res, "delete stack");
}

/** Make one of a stack's photos its cover. */
export async function setStackPrimary(
  client: ApiClient,
  stackId: string,
  photoHash: string,
): Promise<S.SetStackPrimaryResponse> {
  const res = await client.post<unknown>(`/stacks/${stackId}/primary/`, {
    photo_hash: photoHash,
  });
  return parseResponse(S.SetStackPrimaryResponse, res, "set stack cover");
}

/** Start stack detection (bursts, by the user's burst rules). */
export async function detectStacks(
  client: ApiClient,
  options: S.DetectStacksRequest = {},
): Promise<S.DetectionQueuedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/stacks/detect/",
    S.DetectionQueuedResponse,
    "detect stacks",
    options,
  );
}

/* ---- duplicates (exact copies, visual duplicates) ----------------------- */

export type DuplicateListParams = {
  duplicateType?: S.DuplicateType;
  status?: S.ReviewStatus;
  page?: number;
  pageSize?: number;
};

/** One page of duplicate groups (only those with at least two photos), newest first. */
export async function fetchDuplicates(
  client: ApiClient,
  params: DuplicateListParams = {},
): Promise<S.DuplicateListResponse> {
  const query = buildQuery({
    duplicate_type: params.duplicateType,
    status: params.status,
    page: params.page ?? 1,
    page_size: params.pageSize ?? 20,
  });
  const res = await client.get<unknown>(`/duplicates${query}`);
  return parseResponse(S.DuplicateListResponse, res, "duplicates list");
}

/** One duplicate group with all its photos and the one the server suggests keeping. */
export async function fetchDuplicate(
  client: ApiClient,
  duplicateId: string,
): Promise<S.DuplicateDetail> {
  const res = await client.get<unknown>(`/duplicates/${duplicateId}`);
  return parseResponse(S.DuplicateDetail, res, "duplicate details");
}

export async function fetchDuplicateStats(
  client: ApiClient,
): Promise<S.DuplicateStats> {
  const res = await client.get<unknown>("/duplicates/stats");
  return parseResponse(S.DuplicateStats, res, "duplicate stats");
}

/** Keep one photo of a group, and with `trashOthers` move the others to the trash. */
export async function resolveDuplicate(
  client: ApiClient,
  duplicateId: string,
  keepPhotoId: string,
  trashOthers: boolean,
): Promise<S.ResolveDuplicateResponse> {
  const res = await client.post<unknown>(`/duplicates/${duplicateId}/resolve`, {
    keep_photo_id: keepPhotoId,
    trash_others: trashOthers,
  });
  return parseResponse(S.ResolveDuplicateResponse, res, "resolve duplicate");
}

/** Mark a group as not duplicates. */
export async function dismissDuplicate(
  client: ApiClient,
  duplicateId: string,
): Promise<S.DismissDuplicateResponse> {
  const res = await client.post<unknown>(
    `/duplicates/${duplicateId}/dismiss`,
    {},
  );
  return parseResponse(S.DismissDuplicateResponse, res, "dismiss duplicate");
}

/** Undo a resolved group: its trashed photos come back and it is pending again. */
export async function revertDuplicate(
  client: ApiClient,
  duplicateId: string,
): Promise<S.RevertDuplicateResponse> {
  const res = await client.post<unknown>(
    `/duplicates/${duplicateId}/revert`,
    {},
  );
  return parseResponse(S.RevertDuplicateResponse, res, "revert duplicate");
}

/** Delete a duplicate group; its photos stay. */
export async function deleteDuplicate(
  client: ApiClient,
  duplicateId: string,
): Promise<S.UnlinkGroupResponse> {
  const res = await client.delete<unknown>(`/duplicates/${duplicateId}/delete`);
  return parseResponse(S.UnlinkGroupResponse, res, "delete duplicate");
}

/** Resolve many groups at once: each keeps the server''s suggested photo, the rest go to the trash. */
export async function autoResolveDuplicates(
  client: ApiClient,
  ids: string[],
  trashOthers = true,
): Promise<S.AutoResolveResponse> {
  const res = await client.post<unknown>("/duplicates/auto-resolve", {
    ids,
    trash_others: trashOthers,
  });
  return parseResponse(S.AutoResolveResponse, res, "auto-resolve duplicates");
}
/** What a threshold would find right now, without writing anything (1.6.0.52). */
export async function previewDuplicateGroups(
  client: ApiClient,
  visualThreshold: number,
): Promise<S.DuplicatePreview> {
  const res = await client.post<unknown>("/duplicates/preview/", {
    visual_threshold: visualThreshold,
  });
  return parseResponse(S.DuplicatePreview, res, "duplicate preview");
}
/** Start duplicate detection (unset options take the server's defaults). */
export async function detectDuplicates(
  client: ApiClient,
  options: S.DetectDuplicatesRequest = {},
): Promise<S.DetectionQueuedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/duplicates/detect",
    S.DetectionQueuedResponse,
    "detect duplicates",
    options,
  );
}

/** Run synchronous metadata-only quick duplicate scan. */
export async function quickScanDuplicates(
  client: ApiClient,
  options: S.QuickDuplicateScanRequest = {},
): Promise<S.QuickDuplicateScanResponse> {
  const res = await client.post<unknown>(
    "/windows/duplicates/quick-scan/",
    options,
  );
  return parseResponse(
    S.QuickDuplicateScanResponse,
    res,
    "quick scan duplicates",
  );
}

/** Update user note and manual tags on a duplicate group. */
export async function updateDuplicateMeta(
  client: ApiClient,
  duplicateId: string,
  patch: S.DuplicateMetaPatch,
): Promise<S.DuplicateMetaResponse> {
  const res = await client.patch<unknown>(
    `/windows/duplicates/${duplicateId}/meta/`,
    patch,
  );
  return parseResponse(S.DuplicateMetaResponse, res, "update duplicate meta");
}
