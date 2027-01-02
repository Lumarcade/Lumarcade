import { z } from "zod";
import * as S from "../schemas";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import {
  AIRestoreJobStatusSchema,
  AIRestoreStartResponseSchema,
  type AIRestoreJobStatus,
  type AIRestoreRegion,
  type AIRestoreStartResponse,
} from "./shared";

export type { AIRestoreJobStatus, AIRestoreRegion, AIRestoreStartResponse };

/** List AIGC review items above ``min_score`` ordered by descending probability. */
export async function fetchAigcReview(
  client: ApiClient,
  params: { min_score?: number; status?: S.AigcStatus; page?: number; page_size?: number } = {},
): Promise<S.ReviewListResponse> {
  const query = buildQuery(params);
  const res = await client.get<unknown>(`/windows/review/aigc/${query}`);
  return parseResponse(S.ReviewListResponse, res, "AIGC review list");
}

/** Apply batch actions (ignore, confirm, reset, move_to_vault, trash) on AIGC review items. */
export async function postAigcReviewAction(
  client: ApiClient,
  payload: { image_hashes: string[]; action: S.AigcReviewAction },
): Promise<S.ReviewActionResponse> {
  const res = await client.post<unknown>("/windows/review/aigc/action/", payload);
  return parseResponse(S.ReviewActionResponse, res, "AIGC review action");
}

/** List NSFW review items above ``min_score`` ordered by descending probability. */
export async function fetchNsfwReview(
  client: ApiClient,
  params: { min_score?: number; status?: "pending" | "ignored"; page?: number; page_size?: number } = {},
): Promise<S.ReviewListResponse> {
  const query = buildQuery(params);
  const res = await client.get<unknown>(`/windows/review/nsfw/${query}`);
  return parseResponse(S.ReviewListResponse, res, "NSFW review list");
}

/** Apply batch actions (ignore, reset, move_to_vault) on NSFW review items. */
export async function postNsfwReviewAction(
  client: ApiClient,
  payload: { image_hashes: string[]; action: S.NsfwReviewAction },
): Promise<S.ReviewActionResponse> {
  const res = await client.post<unknown>("/windows/review/nsfw/action/", payload);
  return parseResponse(S.ReviewActionResponse, res, "NSFW review action");
}

/** Read AIGC/NSFW content review settings and detector installation status. */
export async function fetchReviewSettings(
  client: ApiClient,
): Promise<S.ReviewSettings> {
  const res = await client.get<unknown>("/windows/review/settings/");
  return parseResponse(S.ReviewSettings, res, "content review settings");
}

/** Update AIGC/NSFW content review settings. */
export async function updateReviewSettings(
  client: ApiClient,
  patch: S.ReviewSettingsPatch,
): Promise<S.ReviewSettings> {
  const res = await client.patch<unknown>("/windows/review/settings/", patch);
  return parseResponse(S.ReviewSettings, res, "update content review settings");
}

/** Auto-detect candidate corner/edge watermark regions on a photo. */
export async function detectPhotoWatermark(
  client: ApiClient,
  imageHash: string,
): Promise<S.WatermarkDetectResponse> {
  const res = await client.post<unknown>(
    `/windows/photos/${encodeURIComponent(imageHash)}/watermark/detect/`,
    {},
  );
  return parseResponse(S.WatermarkDetectResponse, res, "detect photo watermark");
}

/** Run watermark removal preview or save a non-destructive cleaned copy. */
export async function removePhotoWatermark(
  client: ApiClient,
  imageHash: string,
  payload: S.WatermarkRemoveRequest,
): Promise<S.WatermarkRemoveResponse> {
  const res = await client.post<unknown>(
    `/windows/photos/${encodeURIComponent(imageHash)}/watermark/remove/`,
    payload,
  );
  return parseResponse(S.WatermarkRemoveResponse, res, "remove photo watermark");
}

/* ---- optional ComfyUI AI temporal restoration --------------------------- */

const AIRestoreConfigSchema = z.object({
  enabled: z.boolean(),
  default_resolution: z.number(),
  default_frames: z.number(),
  default_fps: z.number(),
  default_prompt: z.string(),
  default_negative_prompt: z.string(),
  comfyui_url: z.string().optional(),
  comfyui_launch_path: z.string().optional(),
  comfyui_idle_shutdown_minutes: z.number().optional(),
  can_auto_start: z.boolean().optional(),
  managed_running: z.boolean().optional(),
  timeout_seconds: z.number().optional(),
  workflow_json: z.string().optional(),
  default_workflow_template: z.string().optional(),
});
export type AIRestoreConfig = z.infer<typeof AIRestoreConfigSchema>;

export type AIRestoreConfigPatch = {
  enabled?: boolean;
  comfyui_url?: string;
  comfyui_launch_path?: string;
  comfyui_idle_shutdown_minutes?: number;
  default_resolution?: number;
  default_frames?: number;
  default_fps?: number;
  default_prompt?: string;
  default_negative_prompt?: string;
  timeout_seconds?: number;
  workflow_json?: string;
};

const AIRestoreDeviceSchema = z.object({
  name: z.string(),
  type: z.string(),
  vram_total: z.number(),
  vram_free: z.number(),
});
export type AIRestoreDevice = z.infer<typeof AIRestoreDeviceSchema>;

const AIRestoreTestResultSchema = z.object({
  reachable: z.boolean(),
  comfyui_version: z.string().optional(),
  devices: z.array(AIRestoreDeviceSchema),
  error: z.string().optional(),
});
export type AIRestoreTestResult = z.infer<typeof AIRestoreTestResultSchema>;

export type AIRestoreStartRequest = {
  image_hash: string;
  region: AIRestoreRegion;
  resolution?: number;
  frames?: number;
  fps?: number;
  start_time?: number;
  prompt?: string;
  negative_prompt?: string;
};

/** Read AI temporal restoration settings (full config for admins, public defaults for users). */
export async function fetchAIRestoreConfig(
  client: ApiClient,
): Promise<AIRestoreConfig> {
  const result = await client.request<unknown>("/ai-restore/config/", {
    method: "GET",
  });
  return parseResponse(AIRestoreConfigSchema, result, "AIRestoreConfig");
}

/** Update AI temporal restoration settings (admin only). */
export async function updateAIRestoreConfig(
  client: ApiClient,
  patch: AIRestoreConfigPatch,
): Promise<AIRestoreConfig> {
  const result = await client.request<unknown>("/ai-restore/config/", {
    method: "POST",
    body: patch,
  });
  return parseResponse(AIRestoreConfigSchema, result, "AIRestoreConfig");
}

/** Test connectivity to a ComfyUI server (admin only). */
export async function testAIRestoreConnection(
  client: ApiClient,
  comfyuiUrl?: string,
): Promise<AIRestoreTestResult> {
  const result = await client.request<unknown>("/ai-restore/test/", {
    method: "POST",
    body: comfyuiUrl !== undefined ? { comfyui_url: comfyuiUrl } : {},
  });
  return parseResponse(
    AIRestoreTestResultSchema,
    result,
    "AIRestoreTestResult",
  );
}

/** Start a non-destructive AI temporal restoration job for a photo or video. */
export async function startAIRestore(
  client: ApiClient,
  payload: AIRestoreStartRequest,
): Promise<AIRestoreStartResponse> {
  const result = await client.request<unknown>("/ai-restore/start/", {
    method: "POST",
    body: payload,
  });
  return parseResponse(
    AIRestoreStartResponseSchema,
    result,
    "AIRestoreStartResponse",
  );
}

/** Poll status of an AI temporal restoration job. */
export async function fetchAIRestoreJobStatus(
  client: ApiClient,
  jobId: string,
): Promise<AIRestoreJobStatus> {
  const result = await client.request<unknown>(
    `/ai-restore/jobs/${encodeURIComponent(jobId)}/`,
    { method: "GET" },
  );
  return parseResponse(AIRestoreJobStatusSchema, result, "AIRestoreJobStatus");
}
