import { z } from "zod";
import * as S from "../schemas";
import { fetchAllPages } from "../transport/pages";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import { triggerJob } from "./shared";

/* ---- jobs -------------------------------------------------------------- */

/** One page of jobs. Staff see everyone's unless `mine` narrows the list to their own. */
export async function fetchJobs(
  client: ApiClient,
  page = 1,
  pageSize = 20,
  options: {
    mine?: boolean;
    status?: "open" | "failed" | "finished";
    jobType?: number;
  } = {},
): Promise<S.JobsResponse> {
  const query = buildQuery({
    page,
    page_size: pageSize,
    mine: options.mine ? "true" : undefined,
    status: options.status,
    job_type: options.jobType,
  });
  const res = await client.get<unknown>(`/jobs/${query}`);
  return parseResponse(S.JobsResponse, res, "jobs");
}

/**
 * Every job of the list, all its pages, 1000 a request (the server's largest page). Staff get
 * everyone's unless `mine` narrows the list to their own.
 */
export async function fetchAllJobs(
  client: ApiClient,
  options: { mine?: boolean } = {},
): Promise<S.Job[]> {
  const query = buildQuery({
    page_size: 1000,
    mine: options.mine ? "true" : undefined,
  });
  const rows = await fetchAllPages(client, `/jobs/${query}`);
  return parseResponse(S.Job.array(), rows, "jobs");
}

/** One job, with its progress. */
export async function fetchJob(
  client: ApiClient,
  jobId: number,
): Promise<S.JobDetail> {
  const res = await client.get<unknown>(`/jobs/${jobId}/`);
  return parseResponse(S.JobDetail, res, "job");
}

/** Cancel a queued or running job (ApiError code job_finished when it has finished). */
export async function cancelJob(
  client: ApiClient,
  jobId: number,
): Promise<S.CancelJobResponse> {
  const res = await client.post<unknown>(`/jobs/${jobId}/cancel/`, {});
  return parseResponse(S.CancelJobResponse, res, "cancel job");
}

/** Pause a queued or running job at its next batch/item boundary. */
export async function pauseJob(
  client: ApiClient,
  jobId: number,
): Promise<S.PauseJobResponse> {
  const res = await client.post<unknown>(`/jobs/${jobId}/pause/`, {});
  return parseResponse(S.PauseJobResponse, res, "pause job");
}

/** Resume a paused job from its saved checkpoint or remaining tasks. */
export async function resumeJob(
  client: ApiClient,
  jobId: number,
): Promise<S.ResumeJobResponse> {
  const res = await client.post<unknown>(`/jobs/${jobId}/resume/`, {});
  return parseResponse(S.ResumeJobResponse, res, "resume job");
}

/** Delete a job from the list. Answers 204. */
export async function deleteJob(
  client: ApiClient,
  jobId: number,
): Promise<void> {
  await client.delete(`/jobs/${jobId}/`);
}

export async function fetchWorkerAvailability(
  client: ApiClient,
): Promise<S.WorkerAvailabilityResponse> {
  const res = await client.get<unknown>("/rqavailable/");
  return parseResponse(
    S.WorkerAvailabilityResponse,
    res,
    "worker availability",
  );
}

/** Trigger an incremental library scan. Returns the queued (or already running) job id. */
/**
 * Read every file of the library again, for the metadata an earlier read could not get (1.6.0.58):
 * a video's QuickTime date and position, say. The same read as rescanning chosen photos.
 */
export async function rescanLibraryMetadata(
  client: ApiClient,
): Promise<S.RescanPhotosResponse> {
  const res = await client.post<unknown>("/photos/rescan-metadata/", {});
  return parseResponse(S.RescanPhotosResponse, res, "rescan library metadata");
}
export async function scanPhotos(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/scanphotos/",
    S.JobTriggerResponse,
    "scan photos",
  );
}

/**
 * Scan another user's library, as that user (admins only, #2037): the same scan as their own Scan
 * button, so the job is theirs. Returns the queued (or their already running) job id.
 */
export async function scanUserPhotos(
  client: ApiClient,
  userId: number,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    `/manage/user/${userId}/scan/`,
    S.JobTriggerResponse,
    "scan user photos",
  );
}

/** Trigger a full library rescan. */
export async function fullScanPhotos(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/fullscanphotos/",
    S.JobTriggerResponse,
    "full scan photos",
  );
}

/** Start the job that removes the photos whose files are gone. */
export async function deleteMissingPhotos(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/deletemissingphotos",
    S.JobTriggerResponse,
    "delete missing photos",
  );
}

/** Scan the user's Nextcloud folder. */
export async function scanNextcloudPhotos(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/nextcloud/scanphotos/",
    S.JobTriggerResponse,
    "scan Nextcloud photos",
  );
}

/** Run text recognition: on the photos without a result yet, or with `fullScan` on every photo. */
export async function generateOcr(
  client: ApiClient,
  fullScan: boolean,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/generateocr/",
    S.JobTriggerResponse,
    "generate OCR",
    { full_scan: fullScan },
  );
}

/**
 * Caption the signed-in user's photos (#2211): the ones without a generated caption, or with
 * `fullScan` every photo. Captions the user wrote are never replaced. A 403 while captioning is
 * off on the server. `downloads_model` says the job waits for the captioning model's download.
 */
export async function generateCaptions(
  client: ApiClient,
  fullScan: boolean,
): Promise<S.CaptionsJobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/generate-captions/",
    S.CaptionsJobStartedResponse,
    "generate captions",
    {
      full_scan: fullScan,
    },
  );
}

/**
 * Find the things in the signed-in user's photos (#2765): the ones without things yet, or with
 * `fullScan` every photo again, after the list of things changed. Only the things and their albums
 * are replaced, never the user's own tags. A 403 while Things are turned off on the server.
 */
export async function findThings(
  client: ApiClient,
  fullScan: boolean,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/find-things/",
    S.JobStartedResponse,
    "find things",
    { full_scan: fullScan },
  );
}

/**
 * Remove photo details (EXIF, GPS, XMP) from the thumbnails older releases wrote, over the whole
 * instance (admins only, #2321). Returns the queued (or already running) job.
 */
export async function stripThumbnailMetadata(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/strip-thumbnail-metadata/",
    S.JobStartedResponse,
    "strip thumbnail metadata",
  );
}

/** What each processing stage still has to do in the caller's library (#2741). */
export async function fetchProcessingStatus(
  client: ApiClient,
): Promise<S.ProcessingStatus> {
  const res = await client.get<unknown>("/library/processing-status/");
  return parseResponse(S.ProcessingStatus, res, "processing status");
}

export async function fetchLibraryPreparation(
  client: ApiClient,
): Promise<S.LibraryPreparation> {
  const res = await client.get<unknown>("/library/preparation/");
  return parseResponse(S.LibraryPreparation, res, "library preparation");
}

export async function startRecognition(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/library/preparation/",
    S.JobStartedResponse,
    "recognition",
  );
}

/**
 * Run now: start the job that catches a processing stage up on the caller's photos (#2741). A 403
 * while the stage is off; its job already running resolves as that job.
 */
export async function runProcessingStage(
  client: ApiClient,
  stage: S.ProcessingStageKey,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/library/processing-status/run/",
    S.JobStartedResponse,
    "run processing stage",
    {
      stage,
    },
  );
}

/**
 * Try again (#2888): ask the face model again about the caller's faces it found no face in, then
 * start the face recognition job as Run now does. A 403 while face detection is off; its job
 * already running resolves as that job.
 */
export async function retryUnmatchedFaces(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/library/processing-status/retry-unmatched-faces/",
    S.JobStartedResponse,
    "retry unmatched faces",
  );
}

/** The post-upgrade tasks this instance still has, and those done in the last day (admins only, #2322). */
export async function fetchUpgradeTasks(
  client: ApiClient,
): Promise<S.UpgradeTaskList> {
  const res = await client.get<unknown>("/upgrade-tasks/");
  return parseResponse(S.UpgradeTaskList, res, "upgrade tasks");
}

/**
 * Start (or retry) a post-upgrade task (admins only, #2322). While another job is queued or
 * running the server refuses with 409 `queue_busy`; its own job running resolves as that job.
 */
export async function startUpgradeTask(
  client: ApiClient,
  key: string,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    `/upgrade-tasks/${encodeURIComponent(key)}/start/`,
    S.JobStartedResponse,
    "upgrade task",
  );
}

/** Not now: hide an optional post-upgrade task for good (400 `task_required` for a required one). */
export async function dismissUpgradeTask(
  client: ApiClient,
  key: string,
): Promise<S.UpgradeTaskList> {
  const res = await client.post<unknown>(
    `/upgrade-tasks/${encodeURIComponent(key)}/dismiss/`,
    {},
  );
  return parseResponse(S.UpgradeTaskList, res, "dismiss upgrade task");
}

/**
 * Look the place names of every photo up again with the current Map Provider, over the whole
 * instance (admins only, #2302). Returns the queued (or already running) job.
 */
export async function lookUpPlaces(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/look-up-places/",
    S.JobStartedResponse,
    "look up place names",
  );
}

/** Delete the duplicate faces of every user's photos, as a job (admins only, #2030). */
export async function deduplicateFaces(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/deduplicate-faces/",
    S.JobStartedResponse,
    "deduplicate faces",
  );
}

/** Whose files Check file contents reads: every user's (`user_id` null) or one user's, optionally one folder. */
export type CheckFileContentsScope = Readonly<{
  user_id: number | null;
  /** Relative to that user's scan directory; empty for the whole library. */
  folder: string;
}>;

/**
 * Read every indexed file again and re-index the ones replaced with their old date kept (admins only,
 * #2040). A folder outside the user's scan directory is a 400 naming `folder`. Returns the queued (or
 * already running) job.
 */
export async function checkFileContents(
  client: ApiClient,
  scope: CheckFileContentsScope,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/check-file-contents/",
    S.JobStartedResponse,
    "check file contents",
    scope,
  );
}

/**
 * Permanently delete every photo in the signed-in user's trash, files included, as a job (#2203).
 * Returns the queued (or already running) job.
 */
export async function emptyTrash(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/photosedit/empty-trash/",
    S.JobStartedResponse,
    "empty trash",
  );
}

export async function fetchTrashCount(
  client: ApiClient,
): Promise<S.TrashCountResponse> {
  const res = await client.get<unknown>("/photosedit/empty-trash/");
  return parseResponse(S.TrashCountResponse, res, "trash count");
}

/**
 * Read the date of the signed-in user's photos again with their current date rules (#437). A date
 * set by hand stays and nothing is written to the files. Returns the queued (or already running) job.
 */
export async function reapplyDateRules(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/photos/reapply-date-rules/",
    S.JobStartedResponse,
    "apply date rules",
  );
}

/**
 * What "Write metadata to files" (#2287) would write for the signed-in user now: where (the saved
 * "Write edits to files"), and how many photos each type writes.
 */
export async function fetchWriteMetadataPreview(
  client: ApiClient,
): Promise<S.WriteMetadataPreview> {
  const res = await client.get<unknown>("/savemetadata/");
  return parseResponse(S.WriteMetadataPreview, res, "write metadata preview");
}

/**
 * Write the edits already in LibrePhotos to the signed-in user's files, as a job (#2287): `types`, or
 * everything their settings write. Returns the queued (or already running) job.
 */
export async function writeMetadataToFiles(
  client: ApiClient,
  types?: readonly string[],
): Promise<S.WriteMetadataStarted | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/savemetadata/",
    S.WriteMetadataStarted,
    "write metadata to files",
    types ? { types } : {},
  );
}

/**
 * Read the files of some of the signed-in user's photos again (#2214), also unchanged ones: their
 * thumbnails, metadata, date and hashes. At most 1,000 photos. ApiError 404 when none is the
 * user's, 400 (`no_files_to_scan`) when none has a file left in their library.
 */
export async function rescanPhotos(
  client: ApiClient,
  photoIds: readonly string[],
): Promise<S.RescanPhotosResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/photos/rescan/",
    S.RescanPhotosResponse,
    "rescan photos",
    { photo_ids: photoIds },
  );
}

/**
 * Scan files an outside process says are new or changed (#900), or folders of them (#2727), and
 * forget the ones it says were deleted or moved away (#2728): paths as the server sees them, at
 * most 1,000 per list. Only paths in the user's library are used; the answer lists the paths left out.
 */
export async function scanFiles(
  client: ApiClient,
  paths: readonly string[],
  removedPaths: readonly string[] = [],
): Promise<S.ScanFilesResponse | S.JobAlreadyRunning> {
  return triggerJob(client, "/scan-files/", S.ScanFilesResponse, "scan files", {
    paths,
    removed_paths: removedPaths,
  });
}

/** Make event albums from the photos added or changed since the last run, and title them. */
export async function generateEventAlbums(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/autoalbumgen/",
    S.JobTriggerResponse,
    "generate event albums",
  );
}

/** Re-title every event album (generateEventAlbums only titles the albums whose photos changed). */
export async function regenerateEventAlbumTitles(
  client: ApiClient,
): Promise<S.JobTriggerResponse> {
  return triggerJob(
    client,
    "/autoalbumtitlegen/",
    S.JobTriggerResponse,
    "regenerate event album titles",
  );
}

/** Clear old main-library face vectors and queue re-extraction & clustering. */
export async function rebuildFaces(
  client: ApiClient,
): Promise<S.FaceRebuildResponse> {
  const res = await client.post<unknown>("/windows/faces/rebuild/", {});
  return parseResponse(S.FaceRebuildResponse, res, "rebuild face vectors");
}

const IdleScheduleStatusSchema = z.object({
  enabled: z.boolean(),
  idle_minutes: z.number(),
  yield_on_active: z.boolean(),
  tasks: z.object({
    scan_photos: z.boolean(),
    scan_faces: z.boolean(),
    cluster_faces: z.boolean(),
  }),
  hourly_hits: z.array(z.number()),
  learned_quiet_hours: z.array(z.number()),
  idle_seconds: z.number(),
  currently_idle: z.boolean(),
  currently_yielding: z.boolean(),
  last_auto_run_at: z.string().nullable(),
  last_auto_run_summary: z.string(),
});
export type IdleScheduleStatus = z.infer<typeof IdleScheduleStatusSchema>;

export type IdleSchedulePatch = {
  enabled?: boolean;
  idle_minutes?: number;
  yield_on_active?: boolean;
  tasks?: Partial<IdleScheduleStatus["tasks"]>;
  reset_learning?: boolean;
};

/** Read the smart idle auto-scheduler status and learned 24h activity histogram. */
export async function fetchIdleSchedule(
  client: ApiClient,
): Promise<IdleScheduleStatus> {
  const result = await client.request<unknown>("/admin/idle-schedule/", {
    method: "GET",
  });
  return parseResponse(IdleScheduleStatusSchema, result, "IdleScheduleStatus");
}

/** Update smart idle auto-scheduler settings or reset learned activity. */
export async function updateIdleSchedule(
  client: ApiClient,
  patch: IdleSchedulePatch,
): Promise<IdleScheduleStatus> {
  const result = await client.request<unknown>("/admin/idle-schedule/", {
    method: "POST",
    body: patch,
  });
  return parseResponse(IdleScheduleStatusSchema, result, "IdleScheduleStatus");
}

/* ---- optional components (on-demand download) ---------------------------- */

export type OptionalComponentStatus =
  | "not_installed"
  | "configured_offline"
  | "downloading"
  | "verifying"
  | "installed"
  | "error"
  | "cancelled";

export type OptionalComponentInfo = S.OptionalComponentInfo;

const ComfyUIStartResponseSchema = z.object({
  ready: z.boolean(),
  can_auto_start: z.boolean(),
  managed_running: z.boolean(),
  error: z.string().optional(),
});

export async function startComfyUI(client: ApiClient) {
  const result = await client.request<unknown>("/windows/optional-components/comfyui/start/", { method: "POST" });
  return parseResponse(ComfyUIStartResponseSchema, result, "ComfyUIStartResponse");
}

export async function fetchOptionalComponents(
  client: ApiClient,
): Promise<{ components: OptionalComponentInfo[] }> {
  return parseResponse(
    S.OptionalComponentList,
    await client.get<unknown>("/optional-components/"),
    "optional components",
  );
}

export async function installOptionalComponent(
  client: ApiClient,
  componentId: string,
): Promise<OptionalComponentInfo> {
  return client.request<OptionalComponentInfo>(
    `/optional-components/${encodeURIComponent(componentId)}/install/`,
    {
      method: "POST",
      body: {},
    },
  );
}

export async function cancelOptionalComponent(
  client: ApiClient,
  componentId: string,
): Promise<OptionalComponentInfo> {
  return client.request<OptionalComponentInfo>(
    `/optional-components/${encodeURIComponent(componentId)}/cancel/`,
    {
      method: "POST",
      body: {},
    },
  );
}

export async function removeOptionalComponent(
  client: ApiClient,
  componentId: string,
): Promise<OptionalComponentInfo> {
  return client.request<OptionalComponentInfo>(
    `/optional-components/${encodeURIComponent(componentId)}/`,
    {
      method: "DELETE",
    },
  );
}

export async function fetchIdleRecognitionStatus(
  client: ApiClient,
): Promise<S.IdleRecognitionStatus> {
  return parseResponse(
    S.IdleRecognitionStatus,
    await client.get<unknown>("/windows/idle-recognition/status/"),
    "idle recognition status",
  );
}

export async function triggerIdleRecognitionRunNow(
  client: ApiClient,
): Promise<S.IdleRecognitionRunNowResponse> {
  return parseResponse(
    S.IdleRecognitionRunNowResponse,
    await client.post<unknown>("/windows/idle-recognition/run-now/", {}),
    "idle recognition run now",
  );
}
