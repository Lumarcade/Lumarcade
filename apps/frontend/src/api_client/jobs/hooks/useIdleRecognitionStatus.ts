import { endpoints, jobKeys, POLL_IDLE_MS, pollWhile } from "@librephotos/api-client";
import type { IdleRecognitionStatus } from "@librephotos/api-client";
import { useQuery } from "@tanstack/react-query";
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
