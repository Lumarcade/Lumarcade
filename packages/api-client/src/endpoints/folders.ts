import * as S from "../schemas";
import { fetchAllPagesWithFirst } from "../transport/pages";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";
import { triggerJob } from "./shared";

/**
 * One page (100 directory entries) of a folder's subfolders; without `path`, of the user's scan
 * directory. ApiError 403 for a folder outside it.
 */
export async function fetchFolderSubfolders(
  client: ApiClient,
  options: { path?: string; page?: number; pageSize?: number; includeEmpty?: boolean } = {},
): Promise<S.FolderSubfoldersResponse> {
  const query = buildQuery({
    path: options.path,
    page: options.page,
    page_size: options.pageSize,
    include_empty: options.includeEmpty ? "1" : undefined,
  });
  const res = await client.get<unknown>(`/folders/subfolders/${query}`);
  return parseResponse(S.FolderSubfoldersResponse, res, "folder subfolders");
}

/**
 * Every subfolder of a folder (all pages, following `next`), with the folder's own paths from the
 * first page; without `path`, of the user's scan directory. ApiError 403 for a folder outside it.
 */
export async function fetchAllFolderSubfolders(
  client: ApiClient,
  options: { path?: string; includeEmpty?: boolean } = {},
): Promise<S.FolderSubfolderListing> {
  const { first, rows } = await fetchAllPagesWithFirst(
    client,
    `/folders/subfolders/${buildQuery({
      path: options.path,
      include_empty: options.includeEmpty ? "1" : undefined,
    })}`,
  );
  const { current_path, parent_path, library_roots } = parseResponse(
    S.FolderSubfoldersResponse,
    first,
    "folder subfolders",
  );
  const results = parseResponse(
    S.FolderSubfolder.array(),
    rows,
    "folder subfolders",
  );
  return { current_path, parent_path, results, library_roots };
}

/**
 * Admin: how many of a user's photos the scan directory `scanDirectory` (with the upload folder
 * `uploadDirectory`, "" for the default) would leave outside their library (#2036). Read only.
 */
export async function fetchScanDirectoryImpact(
  client: ApiClient,
  userId: number,
  scanDirectory: string,
  uploadDirectory: string,
): Promise<S.ScanDirectoryImpact> {
  const query = `scan_directory=${encodeURIComponent(scanDirectory)}&upload_directory=${encodeURIComponent(uploadDirectory)}`;
  const res = await client.get<unknown>(
    `/manage/user/${userId}/scan-directory-impact/?${query}`,
  );
  return parseResponse(S.ScanDirectoryImpact, res, "scan directory impact");
}

/**
 * Admin: move a user's photos outside their current library to their trash, as a job started as
 * them (#2036). Files are not touched. Returns the queued (or already running) job.
 */
export async function trashPhotosOutsideLibrary(
  client: ApiClient,
  userId: number,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    `/manage/user/${userId}/trash-photos-outside-library/`,
    S.JobStartedResponse,
    "trash photos outside the library",
  );
}

/** The folders of the signed-in user's library (#123), the scan directory first. */
export async function fetchOwnLibraryFolders(
  client: ApiClient,
): Promise<S.LibraryFolders> {
  const res = await client.get<unknown>("/library-folders/");
  return parseResponse(S.LibraryFolders, res, "library folders");
}

/**
 * The disks the signed-in user's library lives on, one row per volume, for the sidebar's storage
 * card: the real capacity of each scan root, and `available: false` with no numbers while a disk
 * cannot be read now.
 */
export async function fetchLibraryDiskUsage(
  client: ApiClient,
): Promise<S.LibraryDiskUsage> {
  const res = await client.get<unknown>("/library/disk-usage/");
  return parseResponse(S.LibraryDiskUsage, res, "library disk usage");
}

/** Admin: the folders of a user's library (#123), the scan directory first. */
export async function fetchLibraryFolders(
  client: ApiClient,
  userId: number,
): Promise<S.LibraryFolders> {
  const res = await client.get<unknown>(
    `/manage/user/${userId}/library-folders/`,
  );
  return parseResponse(S.LibraryFolders, res, "library folders");
}

/**
 * Admin: add `path`, an existing folder inside the data root, to a user's library (#123). A 400
 * names `path` when it overlaps a folder of this or another user's library. Returns every folder.
 */
export async function addLibraryFolder(
  client: ApiClient,
  userId: number,
  path: string,
): Promise<S.LibraryFolders> {
  const res = await client.post<unknown>(
    `/manage/user/${userId}/library-folders/`,
    { path },
  );
  return parseResponse(S.LibraryFolders, res, "add library folder");
}

/** Admin: remove a further folder from a user's library (#123); its photos stay. Returns every folder left. */
export async function removeLibraryFolder(
  client: ApiClient,
  userId: number,
  folderId: number,
): Promise<S.LibraryFolders> {
  const res = await client.delete<unknown>(
    `/manage/user/${userId}/library-folders/${folderId}/`,
  );
  return parseResponse(S.LibraryFolders, res, "remove library folder");
}

/**
 * Leave `excludedFolders` out of the signed-in user's library (#791), replacing the list. A 400
 * names `excluded_folders` for a folder outside the library. Returns the library and how many of
 * the user's photos are now outside it.
 */
export async function setExcludedFolders(
  client: ApiClient,
  excludedFolders: string[],
): Promise<S.ExcludedFoldersSaved> {
  const res = await client.request<unknown>("/library-folders/excluded/", {
    method: "PUT",
    body: { excluded_folders: excludedFolders },
  });
  return parseResponse(S.ExcludedFoldersSaved, res, "excluded folders");
}

/** The folders inside `path`, a folder of the signed-in user's library (#791). */
export async function fetchLibrarySubfolders(
  client: ApiClient,
  path: string,
): Promise<S.LibrarySubfolders> {
  const res = await client.get<unknown>(
    `/library-folders/subfolders/${buildQuery({ path })}`,
  );
  return parseResponse(S.LibrarySubfolders, res, "library subfolders");
}

/** Move the signed-in user's photos outside their library to their trash, as a job (#791). */
export async function trashOwnPhotosOutsideLibrary(
  client: ApiClient,
): Promise<S.JobStartedResponse | S.JobAlreadyRunning> {
  return triggerJob(
    client,
    "/library-folders/trash-outside/",
    S.JobStartedResponse,
    "trash own photos outside the library",
  );
}

/** List uningested media files in a single folder within the user's scan roots. */
export async function fetchPendingFolderItems(
  client: ApiClient,
  folderPath: string,
): Promise<S.PendingFolderResponse> {
  const query = buildQuery({ path: folderPath });
  const res = await client.get<unknown>(`/windows/folders/pending/${query}`);
  return parseResponse(S.PendingFolderResponse, res, "pending folder items");
}

/** Read fast-ingest mode configuration and pending AI backfill counts. */
export async function fetchIngestMode(
  client: ApiClient,
): Promise<S.IngestModeStatus> {
  const res = await client.get<unknown>("/windows/ingest-mode/");
  return parseResponse(S.IngestModeStatus, res, "ingest mode status");
}

/** Update fast-ingest mode configuration (admin only). */
export async function updateIngestMode(
  client: ApiClient,
  patch: S.IngestModePatch,
): Promise<S.IngestModeStatus> {
  const res = await client.patch<unknown>("/windows/ingest-mode/", patch);
  return parseResponse(S.IngestModeStatus, res, "update ingest mode");
}

/** Trigger incremental AI backfill jobs for pending items. */
export async function triggerIngestBackfill(
  client: ApiClient,
): Promise<S.IngestBackfillResponse> {
  const res = await client.post<unknown>("/windows/ingest-mode/backfill/");
  return parseResponse(
    S.IngestBackfillResponse,
    res,
    "trigger ingest backfill",
  );
}

/* ---- folders ------------------------------------------------------------ */

export async function fetchDirTree(
  client: ApiClient,
  path: string,
): Promise<S.DirTreeResponse> {
  // Always sent, blank included; encoded so "&", "#" or "+" in a folder name do not cut it short.
  const res = await client.get<unknown>(
    `/dirtree/?path=${encodeURIComponent(path)}`,
  );
  return parseResponse(S.DirTreeResponse, res, "directory tree");
}

export async function fetchDirTreeOpenedTo(
  client: ApiClient,
  path: string,
): Promise<S.DirTreeResponse> {
  const res = await client.get<unknown>(
    `/dirtree/?open=${encodeURIComponent(path)}`,
  );
  return parseResponse(S.DirTreeResponse, res, "directory tree");
}

export async function createFolder(
  client: ApiClient,
  parent: string,
  name: string,
): Promise<S.CreatedFolder> {
  const res = await client.post<unknown>("/dirtree/folders/", {
    parent_path: parent,
    name,
  });
  return parseResponse(S.CreatedFolder, res, "create folder");
}

/** The folders at the top of the user's Nextcloud. */
export async function fetchNextcloudDirs(
  client: ApiClient,
): Promise<S.DirTreeResponse> {
  const res = await client.get<unknown>("/nextcloud/listdir/?fpath=/");
  return parseResponse(S.DirTreeResponse, res, "Nextcloud directories");
}
