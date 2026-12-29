import { endpoints, folderKeys, pollWhile } from "@librephotos/api-client";
import { useQuery } from "@tanstack/react-query";
import { isPrivateDoor } from "../../../util/privateDoor";
import { retryFolderRequest } from "../../albums/hooks/useFetchFolderAlbumsQuery";
import { apiClient } from "../../api";

export function usePendingFolderItemsQuery(folderPath: string) {
  return useQuery({
    queryKey: folderKeys.pending(folderPath),
    queryFn: () => endpoints.fetchPendingFolderItems(apiClient, folderPath),
    enabled: Boolean(folderPath) && !isPrivateDoor(),
    retry: retryFolderRequest,
    refetchInterval: pollWhile(data => Boolean(data.items.length), false),
    refetchIntervalInBackground: false,
  });
}
