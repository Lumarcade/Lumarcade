import { z } from "zod";
import { readStored, STORAGE_KEYS, writeStored } from "../../util/storage";
import type { ReelsEntry, ReelsOrientation } from "./useReelsQueue";

export const REELS_SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_STORED_ITEMS = 50;

const ReelsSessionSchema = z.object({
  userId: z.number().nullable().optional(),
  orientation: z.enum(["all", "portrait", "landscape"]),
  items: z.array(
    z.object({
      key: z.string(),
      photo: z.object({
        id: z.string(),
        image_hash: z.string(),
        rating: z.number().optional(),
      }),
    })
  ),
  activeIndex: z.number(),
  seenIds: z.array(z.string()),
  muted: z.boolean(),
  savedAt: z.number(),
});

export type ReelsSessionSnapshot = {
  userId?: number | null;
  orientation: ReelsOrientation;
  items: ReelsEntry[];
  activeIndex: number;
  seenIds: string[];
  muted: boolean;
  savedAt: number;
};

export function loadReelsSession(
  now: number = Date.now(),
  expectedUserId?: number | null
): ReelsSessionSnapshot | null {
  const saved = readStored(STORAGE_KEYS.reelsSession, ReelsSessionSchema.nullable(), null);
  if (!saved || saved.items.length === 0) return null;
  if (expectedUserId !== undefined && (saved.userId ?? null) !== expectedUserId) {
    clearReelsSession();
    return null;
  }
  if (now - saved.savedAt > REELS_SESSION_TTL_MS || now < saved.savedAt) {
    clearReelsSession();
    return null;
  }
  const activeIndex = Math.max(0, Math.min(Math.floor(saved.activeIndex), saved.items.length - 1));
  return { ...saved, activeIndex };
}

export function saveReelsSession(snapshot: Omit<ReelsSessionSnapshot, "savedAt">, now: number = Date.now()): void {
  if (snapshot.items.length === 0) {
    clearReelsSession();
    return;
  }
  let items = snapshot.items;
  let activeIndex = snapshot.activeIndex;
  if (items.length > MAX_STORED_ITEMS) {
    const start = Math.max(0, Math.min(activeIndex - 10, items.length - MAX_STORED_ITEMS));
    items = items.slice(start, start + MAX_STORED_ITEMS);
    activeIndex = Math.max(0, Math.min(activeIndex - start, items.length - 1));
  }
  const payload: ReelsSessionSnapshot = {
    userId: snapshot.userId ?? null,
    orientation: snapshot.orientation,
    items,
    activeIndex,
    seenIds: snapshot.seenIds,
    muted: snapshot.muted,
    savedAt: now,
  };
  writeStored(STORAGE_KEYS.reelsSession, payload);
}

export function clearReelsSession(): void {
  writeStored(STORAGE_KEYS.reelsSession, null);
}
