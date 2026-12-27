import { accessKeys, endpoints, POLL_IDLE_MS } from "@librephotos/api-client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api";

/** Where this install answers (1.6.0.63): the LAN and tunnel addresses, and the scheme. */
export const useAccessInfoQuery = () =>
  useQuery({
    queryKey: accessKeys.info(),
    queryFn: () => endpoints.fetchAccessInfo(apiClient),
    staleTime: 10_000,
    refetchInterval: query => (query.state.data?.watch ? POLL_IDLE_MS : false),
  });
