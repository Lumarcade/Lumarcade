import { uploadExists } from "../../api_client/upload";
import { calculateMD5 } from "./chunkedUpload";

/** How far the check got: files looked at, of the chosen ones, and how many were already there. */
export type PreflightProgress = Readonly<{ done: number; total: number; existing: number }>;

export type PreflightResult = Readonly<{
  /** The library does not have these yet: the ones to upload. */
  fresh: File[];
  /** Already in this user’s library or repeated within the selection. */
  existing: File[];
  /** Could not be read or asked about; listed rather than dropped. */
  failed: File[];
}>;

/**
 * Ask the server about each chosen file before uploading anything (1.6.0.55).
 *
 * The upload queue already skips a file the library holds, but only once it is
 * that file's turn, so a phone that re-shares last week's photos watches a whole
 * queue go by to learn that nothing was new. Here each file is hashed and asked
 * about a few at a time, and the page says "12 of 40 are new" before a single
 * byte is uploaded, the way Immich's backup screen does.
 *
 * A file that cannot be read, or whose question fails, is reported in `failed`
 * instead of being silently dropped.
 */
export async function preflight(
  files: readonly File[],
  userId: number,
  options: Readonly<{
    onProgress?: (progress: PreflightProgress) => void;
    isCancelled?: () => boolean;
    concurrency?: number;
  }> = {}
): Promise<PreflightResult> {
  const { onProgress, isCancelled = () => false, concurrency = 2 } = options;
  const fresh: File[] = [];
  const existing: File[] = [];
  const failed: File[] = [];
  const accepted = new Set<string>();
  let done = 0;
  let next = 0;

  const checkOne = async (file: File): Promise<void> => {
    try {
      const md5 = await calculateMD5(file, isCancelled);
      const known = await uploadExists(md5, userId, { owner: userId });
      if (known.exists || accepted.has(md5)) {
        existing.push(file);
      } else {
        accepted.add(md5);
        fresh.push(file);
      }
    } catch {
      if (isCancelled()) return;
      failed.push(file);
    }
    done += 1;
    onProgress?.({ done, total: files.length, existing: existing.length });
  };

  const worker = async (): Promise<void> => {
    while (!isCancelled()) {
      const file = files[next];
      next += 1;
      if (file === undefined) {
        return;
      }
      await checkOne(file);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, files.length) }, worker);
  await Promise.all(workers);
  return { fresh, existing, failed };
}
