import { z } from "zod";
import type * as S from "../schemas";
import { runningJobId } from "../transport/client";
import type { ApiClient } from "../transport/types";
import { parseResponse } from "../util/parse";

/* ---------------------------------------------------------------------- *
 * Internal helpers and shared types reused across endpoint domain modules.
 * Only public types explicitly re-exported from index.ts are part of the
 * package surface.
 * ---------------------------------------------------------------------- */

/**
 * Start a job. When one of its kind is already queued or running (409
 * `job_already_running`) this resolves with that job, `already_running: true`,
 * instead of rejecting: the caller follows it rather than reporting an error.
 */
export async function triggerJob<T>(
  client: ApiClient,
  endpoint: string,
  schema: z.ZodType<T>,
  context: string,
  body: object = {},
): Promise<T | S.JobAlreadyRunning> {
  try {
    const res = await client.post<unknown>(endpoint, body);
    return parseResponse(schema, res, context);
  } catch (error) {
    const jobId = runningJobId(error);
    if (jobId === null) throw error;
    return { status: true, job_id: jobId, already_running: true };
  }
}

/**
 * Server-side "select all": instead of listing every photo, the query that describes the photo set
 * (as the bulk photo mutations take it) and the photos left out of it.
 */
export type SelectAllPhotos = {
  query?: S.BulkPhotoQuery;
  excludedHashes?: string[];
};

/**
 * Which photos a bulk photo mutation applies to: the hashes, or with `selectAll` the query and its
 * exclusions (`select_all`, `query`, `excluded_hashes`; what is not set is left out).
 */
export function photoSelection(
  imageHashes: string[],
  selectAll: SelectAllPhotos | undefined,
) {
  if (!selectAll) return { image_hashes: imageHashes };
  return {
    select_all: true,
    query: selectAll.query,
    excluded_hashes: selectAll.excludedHashes,
  };
}

export type AIRestoreRegion = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export const AIRestoreStartResponseSchema = z.object({
  status: z.boolean(),
  job_id: z.string(),
  job_ids: z.array(z.string()),
});
export type AIRestoreStartResponse = z.infer<
  typeof AIRestoreStartResponseSchema
>;

export const AIRestoreJobStatusSchema = z.object({
  job_id: z.string(),
  finished: z.boolean(),
  failed: z.boolean(),
  cancelled: z.boolean(),
  progress_current: z.number(),
  progress_target: z.number(),
  progress_step: z.string().nullable(),
  result: z.object({
    source_image_hash: z.string().optional(),
    restored_image_hash: z.string().nullable().optional(),
    output_path: z.string().optional(),
    resolution: z.number().optional(),
    frames: z.number().optional(),
    error: z.string().optional(),
  }),
  error: z.string().nullable().optional(),
});
export type AIRestoreJobStatus = z.infer<typeof AIRestoreJobStatusSchema>;
