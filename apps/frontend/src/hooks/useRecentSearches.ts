import { useCallback, useEffect, useState } from "react";
import {
  clearRecentSearches,
  forgetRecentSearch,
  migrateLegacyRecentSearches,
  readRecentSearches,
  recordRecentSearch,
  subscribeToRecentSearches,
} from "../util/recentSearches";

const NONE: string[] = [];

export function useRecentSearches(userId: string | undefined) {
  const read = useCallback(() => (userId === undefined ? NONE : readRecentSearches(userId)), [userId]);
  const [stored, setStored] = useState(() => ({ read, searches: read() }));
  let { searches } = stored;
  if (stored.read !== read) {
    searches = read();
    setStored({ read, searches });
  }
  useEffect(() => {
    const unsubscribe = subscribeToRecentSearches(() => setStored({ read, searches: read() }));
    if (userId !== undefined) migrateLegacyRecentSearches(userId);
    return unsubscribe;
  }, [read, userId]);
  return {
    searches,
    record: (term: string) => {
      if (userId !== undefined) recordRecentSearch(userId, term);
    },
    forget: (term: string) => {
      if (userId !== undefined) forgetRecentSearch(userId, term);
    },
    clear: () => {
      if (userId !== undefined) clearRecentSearches(userId);
    },
  };
}
