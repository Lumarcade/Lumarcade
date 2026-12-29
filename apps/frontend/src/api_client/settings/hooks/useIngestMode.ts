import { endpoints, jobKeys, settingsKeys, type IngestModePatch } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isPrivateDoor } from "../../../util/privateDoor";
import { apiClient } from "../../api";

export function useIngestModeQuery() {
  return useQuery({
    queryKey: settingsKeys.ingestMode(),
    queryFn: () => endpoints.fetchIngestMode(apiClient),
    enabled: !isPrivateDoor(),
  });
}

export function useUpdateIngestModeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: IngestModePatch) => endpoints.updateIngestMode(apiClient, patch),
    onSuccess: data => {
      queryClient.setQueryData(settingsKeys.ingestMode(), data);
    },
  });
}

export function useTriggerIngestBackfillMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.triggerIngestBackfill(apiClient),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.ingestMode() });
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
    },
  });
}
