import { describe, expect, it, vi } from "vitest";
import * as core from "../core";
import * as endpoints from "../endpoints";
import * as duplicates from "../endpoints/duplicates";
import * as folders from "../endpoints/folders";
import * as jobs from "../endpoints/jobs";
import * as movies from "../endpoints/movies";
import * as review from "../endpoints/review";
import * as sharing from "../endpoints/sharing";
import * as vault from "../endpoints/vault";
import { createApiClient } from "../transport";
import type { TokenSupplier } from "../transport";

const FUTURE_JWT =
  "eyJhbGciOiJIUzI1NiJ9." +
  Buffer.from(JSON.stringify({ exp: 9999999999, user_id: 1 })).toString("base64url") +
  ".sig";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeClient(body: unknown) {
  const calls: string[] = [];
  const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    (input) => {
      calls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      return Promise.resolve(jsonResponse(body));
    },
  );
  const tokens: TokenSupplier = {
    getAccessToken: () => FUTURE_JWT,
    getRefreshToken: () => "r",
    setAccessToken: () => {},
    clearTokens: () => {},
  };
  const client = createApiClient({
    baseUrl: "https://demo.example.com",
    tokens,
    fetch: fetchMock,
  });
  return { client, calls };
}

const DOMAIN_MODULES = {
  vault,
  movies,
  folders,
  jobs,
  duplicates,
  review,
  sharing,
} as const;

const REQUIRED_DOMAIN_EXPORTS: Record<keyof typeof DOMAIN_MODULES, readonly string[]> = {
  vault: [
    "fetchVaultStatus",
    "setVaultPassphrase",
    "unlockVault",
    "updateVaultGesture",
    "lockVault",
    "fetchVaultAlbums",
    "createVaultAlbum",
    "fetchVaultAlbumItems",
    "fetchVaultRoam",
    "uploadVaultItem",
    "importVaultPhotos",
    "fetchVaultThumbStatus",
    "fetchVaultItemsPage",
    "fetchVaultAlbumItemsPage",
    "fetchVaultTrashedItemsPage",
    "fetchVaultItems",
    "fetchVaultTrashedItems",
    "trashVaultItems",
    "moveOutVaultItems",
    "purgeVaultItems",
    "fetchVaultNames",
    "pullVaultItem",
    "deleteVaultItem",
    "deleteVaultAlbum",
    "fetchVaultDuplicates",
    "resolveVaultDuplicates",
    "detectVaultItemWatermark",
    "removeVaultItemWatermark",
    "startVaultComfyUI",
    "startVaultItemAIRestore",
    "fetchVaultAIRestoreJobStatus",
    "fetchVaultOcr",
    "scanVaultOcr",
    "fetchVaultReview",
    "scanVaultReview",
    "actionVaultReview",
  ],
  movies: [
    "fetchMovieConfig",
    "updateMovieConfig",
    "scanMovieLibrary",
    "scrapeMovieLibrary",
    "fetchMovies",
    "fetchMovieDetail",
    "updateMovieProgress",
  ],
  folders: [
    "fetchFolderSubfolders",
    "fetchAllFolderSubfolders",
    "fetchScanDirectoryImpact",
    "trashPhotosOutsideLibrary",
    "fetchOwnLibraryFolders",
    "fetchLibraryDiskUsage",
    "fetchLibraryFolders",
    "addLibraryFolder",
    "removeLibraryFolder",
    "setExcludedFolders",
    "fetchLibrarySubfolders",
    "trashOwnPhotosOutsideLibrary",
    "fetchPendingFolderItems",
    "fetchIngestMode",
    "updateIngestMode",
    "triggerIngestBackfill",
    "fetchDirTree",
    "fetchDirTreeOpenedTo",
    "createFolder",
    "fetchNextcloudDirs",
  ],
  jobs: [
    "fetchJobs",
    "fetchAllJobs",
    "fetchJob",
    "cancelJob",
    "pauseJob",
    "resumeJob",
    "deleteJob",
    "fetchWorkerAvailability",
    "rescanLibraryMetadata",
    "scanPhotos",
    "scanUserPhotos",
    "fullScanPhotos",
    "deleteMissingPhotos",
    "scanNextcloudPhotos",
    "generateOcr",
    "generateCaptions",
    "findThings",
    "stripThumbnailMetadata",
    "fetchProcessingStatus",
    "fetchLibraryPreparation",
    "startRecognition",
    "runProcessingStage",
    "retryUnmatchedFaces",
    "fetchUpgradeTasks",
    "startUpgradeTask",
    "dismissUpgradeTask",
    "lookUpPlaces",
    "deduplicateFaces",
    "checkFileContents",
    "emptyTrash",
    "fetchTrashCount",
    "reapplyDateRules",
    "fetchWriteMetadataPreview",
    "writeMetadataToFiles",
    "rescanPhotos",
    "scanFiles",
    "generateEventAlbums",
    "regenerateEventAlbumTitles",
    "rebuildFaces",
    "fetchIdleSchedule",
    "updateIdleSchedule",
    "startComfyUI",
    "fetchOptionalComponents",
    "installOptionalComponent",
    "cancelOptionalComponent",
    "removeOptionalComponent",
    "fetchIdleRecognitionStatus",
    "triggerIdleRecognitionRunNow",
  ],
  duplicates: [
    "fetchStacks",
    "fetchStack",
    "fetchStackStats",
    "removePhotosFromStack",
    "mergeStacks",
    "createManualStack",
    "deleteStack",
    "setStackPrimary",
    "detectStacks",
    "fetchDuplicates",
    "fetchDuplicate",
    "fetchDuplicateStats",
    "resolveDuplicate",
    "dismissDuplicate",
    "revertDuplicate",
    "deleteDuplicate",
    "autoResolveDuplicates",
    "previewDuplicateGroups",
    "detectDuplicates",
    "quickScanDuplicates",
    "updateDuplicateMeta",
  ],
  review: [
    "fetchAigcReview",
    "postAigcReviewAction",
    "fetchNsfwReview",
    "postNsfwReviewAction",
    "fetchReviewSettings",
    "updateReviewSettings",
    "detectPhotoWatermark",
    "removePhotoWatermark",
    "fetchAIRestoreConfig",
    "updateAIRestoreConfig",
    "testAIRestoreConnection",
    "startAIRestore",
    "fetchAIRestoreJobStatus",
  ],
  sharing: [
    "setPhotoShareLink",
    "fetchPhotoShareLinks",
    "fetchSharedPhoto",
    "fetchMyPublicPhotos",
    "fetchSharedPhotosByMe",
    "fetchSharedPhotosWithMe",
    "fetchSharedGroupsWithMe",
    "fetchSharedGroupPhotos",
    "fetchSharedPeopleWithMe",
    "fetchSharedPersonPhotos",
    "fetchGallery",
    "fetchGalleryDays",
    "fetchGalleryDayPhotos",
    "fetchGalleryPlaces",
    "fetchGalleryPeople",
    "fetchGalleryPhotographers",
    "fetchGalleryPreview",
    "fetchSharedAlbumsByMe",
    "fetchSharedAlbumsWithMe",
    "setPhotosShared",
    "setUserAlbumShared",
    "addPhotosToAlbum",
    "removePhotosFromAlbum",
    "setAlbumMembership",
    "fetchPersonSharing",
    "setPersonSharing",
    "fetchPersonSharingPending",
    "reviewPersonSharing",
    "fetchAlbumPhotoComments",
    "addAlbumPhotoComment",
    "editAlbumPhotoComment",
    "deleteAlbumPhotoComment",
    "fetchAlbumPhotoLikes",
    "setAlbumPhotoLiked",
    "setAlbumMemberCeiling",
    "fetchLibraryShares",
    "createLibraryShare",
    "updateLibraryShare",
    "deleteLibraryShare",
    "leaveSharedAlbum",
    "setPhotosPublic",
    "setUserAlbumPublic",
  ],
};

describe("endpoint domain split re-export contract", () => {
  it("re-exports every domain module export identically from endpoints and core.endpoints", () => {
    const barrelRecord: Readonly<Record<string, unknown>> = endpoints;
    const coreRecord: Readonly<Record<string, unknown>> = core.endpoints;

    for (const [domain, mod] of Object.entries(DOMAIN_MODULES)) {
      const modRecord: Readonly<Record<string, unknown>> = mod;
      for (const [name, value] of Object.entries(modRecord)) {
        expect(barrelRecord[name], `${domain}.${name} missing or mismatched on endpoints`).toBe(value);
        expect(coreRecord[name], `${domain}.${name} missing or mismatched on core.endpoints`).toBe(value);
      }
    }
  });

  it("exposes all required key functions across the 7 split domains", () => {
    const barrelRecord: Readonly<Record<string, unknown>> = endpoints;
    for (const [domain, names] of Object.entries(REQUIRED_DOMAIN_EXPORTS)) {
      for (const name of names) {
        expect(typeof barrelRecord[name], `${domain}.${name} should be a function`).toBe("function");
      }
    }
  });

  it("does not leak internal shared helpers on endpoints", () => {
    const barrelRecord: Readonly<Record<string, unknown>> = endpoints;
    expect(barrelRecord.triggerJob).toBeUndefined();
    expect(barrelRecord.photoSelection).toBeUndefined();
    expect(barrelRecord.AIRestoreStartResponseSchema).toBeUndefined();
    expect(barrelRecord.AIRestoreJobStatusSchema).toBeUndefined();
  });

  it("keeps split domain functions callable via the barrel export", async () => {
    const share = makeClient({ results: [] });
    await endpoints.fetchPhotoShareLinks(share.client);
    expect(share.calls[0]).toBe("https://demo.example.com/api/photo/share/list");

    const folder = makeClient({ folder: "2026", items: [], truncated: false });
    await endpoints.fetchPendingFolderItems(folder.client, "2026");
    expect(folder.calls[0]).toBe("https://demo.example.com/api/windows/folders/pending/?path=2026");

    const movie = makeClient({ root_path: "", has_tmdb_key: false, tmdb_enabled: false, last_scanned_at: null });
    await endpoints.fetchMovieConfig(movie.client);
    expect(movie.calls[0]).toBe("https://demo.example.com/api/windows/movies/config/");
  });
});
