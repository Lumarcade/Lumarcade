import { z } from "zod";

/**
 * One folder of a directory tree: `GET /dirtree/?path=` (admin, below the data root) and
 * `GET /nextcloud/listdir/?fpath=` (the user's Nextcloud). Both answer a list of these.
 */
export const FolderKind = z.enum([
  "folder",
  "home",
  "drive",
  "pictures",
  "desktop",
  "documents",
  "downloads",
]);
export type FolderKind = z.infer<typeof FolderKind>;

export type DirTree = {
  title: string;
  absolute_path: string;
  children: DirTree[];
  kind?: FolderKind | undefined;
};

export const DirTree: z.ZodType<DirTree> = z.lazy(() =>
  z.object({
    title: z.string(),
    absolute_path: z.string(),
    children: z.array(DirTree),
    kind: FolderKind.optional(),
  }),
);

export const DirTreeResponse = z.array(DirTree);
export type DirTreeResponse = z.infer<typeof DirTreeResponse>;

/**
 * `POST /dirtree/folders/` (admin, #2035): the folder made, and its parent listed again one level
 * deep, with the new folder among its children.
 */
export const CreatedFolder = z.object({
  absolute_path: z.string(),
  parent: DirTree,
});
export type CreatedFolder = z.infer<typeof CreatedFolder>;

/**
 * One volume that holds a root of the library: `GET /library/disk-usage/`. `available` is false,
 * with no numbers, while the disk cannot be read now (a removable drive that is unplugged).
 */
export const LibraryDisk = z.object({
  /** The volume as the user spells it: a drive letter (`G:`), a UNC share, or the root path itself. */
  volume: z.string(),
  /** The first root on that volume; the scan directory comes first. */
  path: z.string(),
  available: z.boolean(),
  total_storage: z.number().nullable(),
  used_storage: z.number().nullable(),
  free_storage: z.number().nullable(),
});
export type LibraryDisk = z.infer<typeof LibraryDisk>;

/** `GET /library/disk-usage/`: every disk the library's roots live on, one row per volume. */
export const LibraryDiskUsage = z.object({
  disks: z.array(LibraryDisk),
});
export type LibraryDiskUsage = z.infer<typeof LibraryDiskUsage>;

export const PendingFolderItem = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  kind: z.enum(["image", "video"]),
  size: z.number(),
  mtime: z.string(),
  is_writing: z.boolean(),
});
export type PendingFolderItem = z.infer<typeof PendingFolderItem>;

export const PendingFolderResponse = z.object({
  folder: z.string(),
  items: z.array(PendingFolderItem),
  total: z.number().optional(),
  truncated: z.boolean(),
});
export type PendingFolderResponse = z.infer<typeof PendingFolderResponse>;
