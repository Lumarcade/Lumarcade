import { endpoints, jobKeys } from "@librephotos/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api";

export function useRebuildFacesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.rebuildFaces(apiClient),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
    },
  });
}
