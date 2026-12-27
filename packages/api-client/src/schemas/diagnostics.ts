import { z } from "zod";

/**
 * Why the web server could not serve an original file (`GET /media/diagnostics/{hash}/`, admin,
 * api/views/serving_diagnostics.py).
 *
 * `mode_bits` means the diagnosis is conclusive and the offending path is named.
 * `not_mode_bits` is the more interesting answer: the permissions along the path
 * already allow the read, so whatever refused the request is something chmod
 * cannot reach -- SELinux labelling, a remapped runtime, or a rebuilt proxy.
 */
const MediaDiagnosticsCause = z.enum(["missing", "mode_bits", "not_mode_bits", "unknown"]);

export const MediaDiagnostics = z.object({
  path: z.string().nullable(),
  exists: z.boolean().optional(),
  readable_by_webserver: z.boolean().optional(),
  cause: MediaDiagnosticsCause,
  blocking: z
    .object({
      path: z.string(),
      kind: z.enum(["directory", "file"]),
      mode: z.string().optional(),
      uid: z.number().optional(),
      gid: z.number().optional(),
    })
    .nullable(),
  webserver: z.object({ uid: z.number(), gid: z.number() }).optional(),
  mount: z
    .object({
      point: z.string(),
      type: z.string(),
      options: z.array(z.string()).optional(),
      read_only: z.boolean(),
      permissions_from_mount: z.boolean(),
      network: z.boolean(),
    })
    .nullish(),
  // Remedy keys; the web shows the ones it knows, so a newer backend's do not fail the parse.
  remedies: z.array(z.string()),
});
export type MediaDiagnostics = z.infer<typeof MediaDiagnostics>;

/** `GET/POST /db-backup/` (1.6.0.60): the SQLite backups of this install, newest first. */
export const RecoveryPoints = z.object({ points: z.array(z.string()) });
export const RecoveryState = z.object({
  last: z.string().optional(),
  backup: z.string().optional(),
  sync: z.string().optional(),
  restore: z.string().optional(),
});
export const RecoveryReport = RecoveryPoints.extend({
  enabled: z.boolean(),
  keep: z.number(),
  target: z.string(),
  state: RecoveryState,
});

export const DatabaseBackupResponse = z.object({
  message: z.string(),
  backups: z.array(
    z.object({
      name: z.string(),
      size_bytes: z.number(),
      created_at: z.string(),
    })
  ),
});
export type DatabaseBackupResponse = z.infer<typeof DatabaseBackupResponse>;

/** `GET /access/` (1.6.0.63): where this install answers, from the request's view. */
const WatchMode = z.enum(["live", "periodic", "away", "pending", "off", "missing", "error"]);
export const AccessInfo = z.object({
  watch: z.object({ enabled: z.boolean(), mode: WatchMode, folders: z.array(WatchMode) }).optional(),
  scheme: z.string(),
  host: z.string(),
  is_secure: z.boolean(),
  lan_urls: z.array(z.string()),
  tunnel_urls: z.array(z.string()),
});
export type AccessInfo = z.infer<typeof AccessInfo>;

/** `GET /library-health/` (1.6.0.64): what is still waiting for a decision. */
export const LibraryHealth = z.object({
  photos: z.number(),
  videos: z.number(),
  undated: z.number(),
  unlocated: z.number(),
  without_thumbnail: z.number(),
  duplicates: z.number(),
  trash: z.number(),
  unnamed_people: z.number(),
  duplicate_bytes: z.number().optional(),
  trash_bytes: z.number().optional(),
});
export type LibraryHealth = z.infer<typeof LibraryHealth>;

/** `POST /db-backup/export/` (1.6.0.75): where the copy of a backup went. */
export const ExportBackupResponse = z.object({
  message: z.string(),
  path: z.string(),
  size_bytes: z.number(),
});
export type ExportBackupResponse = z.infer<typeof ExportBackupResponse>;
