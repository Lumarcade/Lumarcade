import { endpoints, jobKeys, POLL_IDLE_MS, pollWhile } from "@librephotos/api-client";
import type { IdleRecognitionStatus } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isPrivateDoor } from "../../../util/privateDoor";
import { apiClient } from "../../api";

export function useIdleRecognitionStatusQuery() {
  return useQuery({
    queryKey: jobKeys.idleRecognition(),
    queryFn: () => endpoints.fetchIdleRecognitionStatus(apiClient),
    enabled: !isPrivateDoor(),
    refetchInterval: pollWhile<IdleRecognitionStatus>(data => data.active, POLL_IDLE_MS),
    retry: false,
  });
}

export function useRunIdleRecognitionNowMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.triggerIdleRecognitionRunNow(apiClient),
    onSuccess: data => {
      queryClient.setQueryData(jobKeys.idleRecognition(), data.status);
    },
  });
}
