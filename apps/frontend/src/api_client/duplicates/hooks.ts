import { duplicateKeys, endpoints } from "@librephotos/api-client";
import type {
  DetectDuplicatesRequest,
  DuplicateMetaPatch,
  DuplicateType,
  QuickDuplicateScanRequest,
  ReviewStatus,
} from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api";
import { startJob } from "../jobs/startJob";

// Fetch duplicate groups list with pagination
const useFetchDuplicatesQuery = (
  duplicateType?: DuplicateType,
  status?: ReviewStatus,
  page: number = 1,
  pageSize: number = 20
) =>
  useQuery({
    queryKey: duplicateKeys.list(duplicateType, status, page, pageSize),
    queryFn: () => endpoints.fetchDuplicates(apiClient, { duplicateType, status, page, pageSize }),
  });

// Fetch single duplicate group details
const useFetchDuplicateQuery = (duplicateId: string) =>
  useQuery({
    queryKey: duplicateKeys.detail(duplicateId),
    queryFn: () => endpoints.fetchDuplicate(apiClient, duplicateId),
    enabled: !!duplicateId,
  });

// Fetch duplicate stats
const useFetchDuplicateStatsQuery = (options?: { staleTime?: number }) =>
  useQuery({
    queryKey: duplicateKeys.stats(),
    queryFn: () => endpoints.fetchDuplicateStats(apiClient),
    staleTime: options?.staleTime,
  });

// Detect duplicates mutation
export const useDetectDuplicatesMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: DetectDuplicatesRequest = {}) =>
      startJob(() => endpoints.detectDuplicates(apiClient, options)),
    onSuccess: () => {
      // Invalidate stats to show updated detection status
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

export * from "./hooks/usePreviewDuplicatesMutation";

// Synchronous metadata-only quick duplicate scan (1.9.0.13)
export const useQuickScanDuplicatesMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: QuickDuplicateScanRequest = {}) => endpoints.quickScanDuplicates(apiClient, options),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Update duplicate group note and manual tags (1.9.0.13)
export const useUpdateDuplicateMetaMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: DuplicateMetaPatch }) =>
      endpoints.updateDuplicateMeta(apiClient, id, patch),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
    },
  });
};

// Resolve many groups at once: each keeps the server's suggested photo (1.6.0.37)
export const useAutoResolveDuplicatesMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, trashOthers = true }: { ids: string[]; trashOthers?: boolean }) =>
      endpoints.autoResolveDuplicates(apiClient, ids, trashOthers),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Resolve duplicate group mutation
export const useResolveDuplicateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, keep_photo_id, trash_others }: { id: string; keep_photo_id: string; trash_others: boolean }) =>
      endpoints.resolveDuplicate(apiClient, id, keep_photo_id, trash_others),
    onSuccess: (_, { id }) => {
      // Invalidate the specific duplicate and the list
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Dismiss duplicate group mutation
export const useDismissDuplicateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (duplicateId: number | string) => endpoints.dismissDuplicate(apiClient, String(duplicateId)),
    onSuccess: (_, duplicateId) => {
      const id = String(duplicateId);
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Revert duplicate resolution mutation
export const useRevertDuplicateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (duplicateId: number | string) => endpoints.revertDuplicate(apiClient, String(duplicateId)),
    onSuccess: (_, duplicateId) => {
      const id = String(duplicateId);
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Delete duplicate group mutation
export const useDeleteDuplicateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (duplicateId: number | string) => endpoints.deleteDuplicate(apiClient, String(duplicateId)),
    onSuccess: (_, duplicateId) => {
      const id = String(duplicateId);
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.all });
      void queryClient.invalidateQueries({ queryKey: duplicateKeys.stats() });
    },
  });
};

// Alias exports for compatibility with component usage
export const useDuplicateQuery = (duplicateId: string) => useFetchDuplicateQuery(duplicateId);

export const useDuplicatesQuery = (params: {
  duplicate_type?: DuplicateType;
  review_status?: ReviewStatus;
  page?: number;
  page_size?: number;
}) => useFetchDuplicatesQuery(params.duplicate_type, params.review_status, params.page, params.page_size);

export const useDuplicateStatsQuery = useFetchDuplicateStatsQuery;
