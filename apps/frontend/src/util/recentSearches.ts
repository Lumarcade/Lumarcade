import { z } from "zod";
import { isPrivateDoor } from "./privateDoor";
import { readStored, STORAGE_KEYS, subscribeStored, writeStored } from "./storage";

export const RECENT_SEARCHES_LIMIT = 8;

const StoredSearches = z.record(z.string(), z.array(z.string()).catch([]));
type StoredSearches = z.infer<typeof StoredSearches>;

const LegacySearches = z.array(z.string());

export function migrateLegacyRecentSearches(userId: string): void {
  if (isPrivateDoor()) return;
  const legacy = readStored(STORAGE_KEYS.recentSearches, LegacySearches, []);
  if (legacy.length > 0) writeStored(STORAGE_KEYS.recentSearches, { [userId]: legacy.slice(0, RECENT_SEARCHES_LIMIT) });
}

const readAll = (): StoredSearches => readStored(STORAGE_KEYS.recentSearches, StoredSearches, {});

export const readRecentSearches = (userId: string): string[] =>
  isPrivateDoor() ? [] : (readAll()[userId] ?? []).slice(0, RECENT_SEARCHES_LIMIT);

export const subscribeToRecentSearches = (listener: () => void) =>
  subscribeStored(STORAGE_KEYS.recentSearches, listener);

const sameSearch = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();

export function recordRecentSearch(userId: string, term: string): void {
  if (isPrivateDoor()) return;
  term = term.trim();
  if (!term) return;
  const earlier = readRecentSearches(userId).filter(other => !sameSearch(other, term));
  writeStored(STORAGE_KEYS.recentSearches, {
    ...readAll(),
    [userId]: [term, ...earlier].slice(0, RECENT_SEARCHES_LIMIT),
  });
}

export function forgetRecentSearch(userId: string, term: string): void {
  if (isPrivateDoor()) return;
  writeStored(STORAGE_KEYS.recentSearches, {
    ...readAll(),
    [userId]: readRecentSearches(userId).filter(other => !sameSearch(other, term)),
  });
}

export function clearRecentSearches(userId: string): void {
  if (isPrivateDoor()) return;
  const { [userId]: _cleared, ...others } = readAll();
  writeStored(STORAGE_KEYS.recentSearches, others);
}
