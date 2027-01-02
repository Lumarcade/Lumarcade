import {
  endpoints,
  POLL_VAULT_DUPLICATES_MS,
  pollWhile,
  vaultKeys,
  type VaultAIRestoreJobStatus,
  type VaultDuplicatesResponse,
} from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api";
import { mutationErrorMeta, type MutationErrorOptions } from "../mutationErrors";

function useRefreshVaultSandbox() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: vaultKeys.all });
}

const duplicatesRefetchInterval = pollWhile<VaultDuplicatesResponse>(
  data => Boolean(data.scanning),
  false,
  POLL_VAULT_DUPLICATES_MS
);

export const useVaultDuplicatesQuery = (grant: string, enabled = true) =>
  useQuery({
    queryKey: vaultKeys.duplicates(grant),
    queryFn: () => endpoints.fetchVaultDuplicates(apiClient, grant),
    enabled: enabled && grant !== "",
    refetchInterval: duplicatesRefetchInterval,
    refetchIntervalInBackground: false,
  });

export const useResolveVaultDuplicatesMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVaultSandbox();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: { trashIds: number[]; keepId?: number | null }) =>
      endpoints.resolveVaultDuplicates(apiClient, grant, args.trashIds, args.keepId),
    onSuccess: refresh,
  });
};

export const useStartVaultComfyUIMutation = (grant: string, options: MutationErrorOptions = {}) =>
  useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: () => endpoints.startVaultComfyUI(apiClient, grant),
  });

export const useStartVaultAIRestoreMutation = (grant: string, options: MutationErrorOptions = {}) =>
  useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: {
      itemId: number;
      region?: { left: number; top: number; right: number; bottom: number };
      start_time?: number;
      resolution?: number;
      fps?: number;
      frames?: number;
      prompt?: string;
      negative_prompt?: string;
      seed?: number;
    }) => {
      const { itemId, ...payload } = args;
      return endpoints.startVaultItemAIRestore(apiClient, itemId, grant, payload);
    },
  });

const aiRestoreRefetchInterval = pollWhile<VaultAIRestoreJobStatus>(data => !data.finished, false);

export const useVaultAIRestoreJobQuery = (grant: string, jobId: string | null) =>
  useQuery({
    queryKey: vaultKeys.aiRestoreJob(grant, jobId ?? ""),
    queryFn: () => endpoints.fetchVaultAIRestoreJobStatus(apiClient, jobId ?? "", grant),
    enabled: grant !== "" && Boolean(jobId),
    refetchInterval: aiRestoreRefetchInterval,
  });

export const useVaultOcrQuery = (grant: string, query: string, albumId: number | null, enabled = true) =>
  useQuery({
    queryKey: vaultKeys.ocr(grant, query, albumId),
    queryFn: () => endpoints.fetchVaultOcr(apiClient, grant, { query, albumId }),
    enabled: enabled && grant !== "",
  });

export const useScanVaultOcrMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVaultSandbox();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: { itemIds?: number[]; albumId?: number | null; limit?: number; force?: boolean } = {}) =>
      endpoints.scanVaultOcr(apiClient, grant, args),
    onSuccess: refresh,
  });
};

export const useVaultReviewQuery = (
  grant: string,
  status: "pending" | "confirmed" | "ignored" | "all",
  albumId: number | null,
  enabled = true
) =>
  useQuery({
    queryKey: vaultKeys.review(grant, status, albumId),
    queryFn: () => endpoints.fetchVaultReview(apiClient, grant, { status, albumId }),
    enabled: enabled && grant !== "",
  });

export const useScanVaultReviewMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVaultSandbox();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: { itemIds?: number[]; albumId?: number | null; limit?: number; force?: boolean } = {}) =>
      endpoints.scanVaultReview(apiClient, grant, args),
    onSuccess: refresh,
  });
};

export const useActionVaultReviewMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVaultSandbox();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: { itemIds: number[]; action: "confirm" | "ignore" | "reset" | "trash" }) =>
      endpoints.actionVaultReview(apiClient, grant, args.itemIds, args.action),
    onSuccess: refresh,
  });
};
