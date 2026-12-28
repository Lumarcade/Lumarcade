import type { DuplicateDetail, DuplicatePhoto } from "@librephotos/api-client";
import type { TFunction } from "i18next";

export function formatMatchReasonBadges(reasons: readonly string[] | undefined, t: TFunction): string[] {
  if (!reasons || reasons.length === 0) return [];
  const reasonSet = new Set(reasons);
  const badges: string[] = [];

  const hasSameSize = reasonSet.has("same_size");
  const hasDuration1s = reasonSet.has("duration_within_1s");
  const hasSameResolution = reasonSet.has("same_resolution");
  const hasLooseDuration = reasonSet.has("same_duration_loose");

  let consumedSize = false;

  if (reasonSet.has("exact_md5") || reasonSet.has("same_image_hash")) {
    badges.push(t("duplicates.reasons.exact_content"));
  }

  for (const reason of reasons) {
    if (reason.startsWith("phash_dist:")) {
      const dist = Number(reason.slice("phash_dist:".length));
      if (Number.isFinite(dist) && dist >= 0) {
        badges.push(t("duplicates.reasons.visual_similar_dist", { distance: dist }));
      } else {
        badges.push(t("duplicates.reasons.visual_similar"));
      }
      break;
    }
  }

  if (hasLooseDuration) {
    badges.push(t("duplicates.reasons.same_duration_loose"));
  } else if (hasSameSize && hasDuration1s) {
    badges.push(t("duplicates.reasons.same_size_duration"));
    consumedSize = true;
  } else if (hasDuration1s) {
    badges.push(t("duplicates.reasons.duration_within_1s"));
  }

  if (hasSameSize && hasSameResolution && !consumedSize) {
    badges.push(t("duplicates.reasons.same_size_resolution"));
    consumedSize = true;
  } else if (hasSameResolution) {
    badges.push(t("duplicates.reasons.same_resolution"));
  }

  if (hasSameSize && !consumedSize) {
    badges.push(t("duplicates.reasons.same_size"));
  }

  return badges;
}

function comparePaths(aPath: string | null | undefined, bPath: string | null | undefined): number {
  const aLen = aPath ? aPath.length : Number.POSITIVE_INFINITY;
  const bLen = bPath ? bPath.length : Number.POSITIVE_INFINITY;
  if (aLen !== bLen) return aLen - bLen;
  if (aPath && bPath && aPath !== bPath) return aPath < bPath ? -1 : 1;
  return 0;
}

function compareResolutionAndSize(a: DuplicatePhoto, b: DuplicatePhoto): number {
  const aRes = a.width && a.height ? a.width * a.height : -1;
  const bRes = b.width && b.height ? b.width * b.height : -1;
  if (aRes !== bRes) return bRes - aRes;
  if (a.size !== b.size) return b.size - a.size;
  return 0;
}

/**
 * Pick the default photo to keep, matching backend `Duplicate.auto_select_best_photo()`.
 */
export function pickDefaultDuplicatePhoto(duplicate: DuplicateDetail): DuplicatePhoto | undefined {
  if (!duplicate.photos.length) return undefined;
  const kept = duplicate.photos.find(p => p.is_kept);
  if (kept) return kept;

  if (duplicate.suggested_photo_id) {
    const byId = duplicate.photos.find(p => p.id === duplicate.suggested_photo_id);
    if (byId) return byId;
  }

  if (duplicate.suggested_photo_hash) {
    const byHash = duplicate.photos.find(p => p.image_hash === duplicate.suggested_photo_hash);
    if (byHash) return byHash;
  }

  return [...duplicate.photos].sort((a, b) => {
    if (duplicate.duplicate_type === "exact_copy") {
      const pathCmp = comparePaths(a.file_path, b.file_path);
      if (pathCmp !== 0) return pathCmp;
      const resCmp = compareResolutionAndSize(a, b);
      if (resCmp !== 0) return resCmp;
    } else {
      const resCmp = compareResolutionAndSize(a, b);
      if (resCmp !== 0) return resCmp;
      const pathCmp = comparePaths(a.file_path, b.file_path);
      if (pathCmp !== 0) return pathCmp;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}
