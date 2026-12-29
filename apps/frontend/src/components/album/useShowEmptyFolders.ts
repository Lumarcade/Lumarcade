import { useCallback } from "react";
import { z } from "zod";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";

export const SHOW_EMPTY_FOLDERS_STORAGE_KEY = STORAGE_KEYS.folderShowEmpty;

/**
 * Persisted toggle for whether the folder explorer lists folders with 0 indexed items.
 */
export function useShowEmptyFolders(): [boolean, (next: boolean) => void] {
  const [showEmptyFolders, updateShowEmptyFolders] = useStoredState(SHOW_EMPTY_FOLDERS_STORAGE_KEY, z.boolean(), false);

  const setShowEmptyFolders = useCallback(
    (next: boolean) => {
      updateShowEmptyFolders(() => next);
    },
    [updateShowEmptyFolders]
  );

  return [showEmptyFolders, setShowEmptyFolders];
}
