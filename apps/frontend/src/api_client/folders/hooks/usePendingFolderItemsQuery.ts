import {
  endpoints,
  folderKeys,
  POLL_PENDING_FOLDER_MAX_MS,
  POLL_PENDING_FOLDER_MS,
  pollWhileBackoff,
  type PendingFolderResponse,
} from "@librephotos/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { isPrivateDoor } from "../../../util/privateDoor";
import { retryFolderRequest } from "../../albums/hooks/useFetchFolderAlbumsQuery";
import { apiClient } from "../../api";

export function createPendingFolderRefetchInterval(_folderPath = "") {
  return pollWhileBackoff<PendingFolderResponse>(
    data => data.items.length > 0,
    data =>
      `${data.total ?? data.items.length}:${data.items.map(item => `${item.id}:${item.is_writing ? 1 : 0}`).join(",")}`,
    {
      baseMs: POLL_PENDING_FOLDER_MS,
      maxMs: POLL_PENDING_FOLDER_MAX_MS,
      idleMs: false,
    }
  );
}

export function usePendingFolderItemsQuery(folderPath: string) {
  const refetchInterval = useMemo(() => createPendingFolderRefetchInterval(folderPath), [folderPath]);
  return useQuery({
    queryKey: folderKeys.pending(folderPath),
    queryFn: () => endpoints.fetchPendingFolderItems(apiClient, folderPath),
    enabled: Boolean(folderPath) && !isPrivateDoor(),
    retry: retryFolderRequest,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}
