import { endpoints, pollWhile, type OptionalComponentInfo } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api";

export type { OptionalComponentInfo };

const QUERY_KEY = ["optional-components"] as const;

export function useOptionalComponentsQuery(enabled = true) {
  return useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const data = await endpoints.fetchOptionalComponents(apiClient);
      return data.components;
    },
    enabled,
    refetchInterval: pollWhile<OptionalComponentInfo[]>(
      list => list.some(c => c.status === "downloading" || c.status === "verifying"),
      false
    ),
  });
}

export function useInstallOptionalComponentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (componentId: string) => endpoints.installOptionalComponent(apiClient, componentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
}

export function useCancelOptionalComponentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (componentId: string) => endpoints.cancelOptionalComponent(apiClient, componentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
}

export function useRemoveOptionalComponentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (componentId: string) => endpoints.removeOptionalComponent(apiClient, componentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
}

export function useStartComfyUIMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.startComfyUI(apiClient),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
}
