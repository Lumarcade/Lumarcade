import {
  albumKeys,
  endpoints,
  photoGridKeys,
  photoKeys,
  pollWhile,
  statsKeys,
  vaultKeys,
  vaultRoamKeys,
  type VaultItemPage,
  type VaultListOptions,
} from "@librephotos/api-client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { vaultUploadConcurrencyForTier } from "../../util/performanceTier";
import { apiClient } from "../api";
import { mutationErrorMeta, type MutationErrorOptions } from "../mutationErrors";
import { selectionArgs, type PhotoSelection } from "../photos/photoSelection";

export {
  useActionVaultReviewMutation,
  useResolveVaultDuplicatesMutation,
  useScanVaultOcrMutation,
  useScanVaultReviewMutation,
  useStartVaultAIRestoreMutation,
  useStartVaultComfyUIMutation,
  useVaultAIRestoreJobQuery,
  useVaultDuplicatesQuery,
  useVaultOcrQuery,
  useVaultReviewQuery,
} from "./sandboxHooks";

export const fetchPrivateDoorStatus = () => endpoints.fetchVaultStatus(apiClient);

export const useVaultStatusQuery = (grant: string, enabled: boolean) =>
  useQuery({
    queryKey: vaultKeys.status(grant),
    queryFn: () => endpoints.fetchVaultStatus(apiClient, grant || undefined),
    enabled,
    staleTime: 30_000,
  });

const thumbStatusRefetchInterval = pollWhile<{ pending: number }>(data => data.pending > 0, false);

export const useVaultThumbStatusQuery = (grant: string, enabled: boolean) =>
  useQuery({
    queryKey: vaultKeys.thumbStatus(grant),
    queryFn: () => endpoints.fetchVaultThumbStatus(apiClient, grant),
    enabled: enabled && grant !== "",
    refetchInterval: thumbStatusRefetchInterval,
  });

export const useVaultAlbumsQuery = (grant: string) =>
  useQuery({
    queryKey: vaultKeys.albums(grant),
    queryFn: () => endpoints.fetchVaultAlbums(apiClient, grant),
    enabled: grant !== "",
  });

export const VAULT_PAGE_SIZE = 200;

export const useVaultItemsQuery = (albumId: number | null, grant: string, options?: VaultListOptions) =>
  useQuery({
    queryKey: albumId === null ? vaultKeys.allItems(grant, options) : vaultKeys.items(albumId, grant, options),
    queryFn: () =>
      albumId === null
        ? endpoints.fetchVaultItems(apiClient, grant, options)
        : endpoints.fetchVaultAlbumItems(apiClient, albumId, grant, options),
    enabled: grant !== "",
  });

export const useVaultItemsInfiniteQuery = (
  albumId: number | null,
  grant: string,
  options?: VaultListOptions,
  enabled = true,
  pageSize = VAULT_PAGE_SIZE
) =>
  useInfiniteQuery<VaultItemPage>({
    queryKey:
      albumId === null
        ? vaultKeys.allItemsPages(grant, options, pageSize)
        : vaultKeys.itemsPages(albumId, grant, options, pageSize),
    queryFn: ({ pageParam, signal }) => {
      const page = typeof pageParam === "number" && pageParam > 0 ? pageParam : 1;
      const reqOptions = { ...options, page, pageSize, signal };
      return albumId === null
        ? endpoints.fetchVaultItemsPage(apiClient, grant, reqOptions)
        : endpoints.fetchVaultAlbumItemsPage(apiClient, albumId, grant, reqOptions);
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.next === null
        ? undefined
        : (lastPage.page ?? (typeof lastPageParam === "number" ? lastPageParam : 1)) + 1,
    enabled: enabled && grant !== "",
  });

export const useVaultTrashedItemsQuery = (grant: string, enabled = true) =>
  useQuery({
    queryKey: vaultKeys.trashedItems(grant),
    queryFn: () => endpoints.fetchVaultTrashedItems(apiClient, grant),
    enabled: enabled && grant !== "",
  });

export const useVaultTrashedItemsInfiniteQuery = (grant: string, enabled = true, pageSize = VAULT_PAGE_SIZE) =>
  useInfiniteQuery<VaultItemPage>({
    queryKey: vaultKeys.trashedItemsPages(grant, pageSize),
    queryFn: ({ pageParam, signal }) => {
      const page = typeof pageParam === "number" && pageParam > 0 ? pageParam : 1;
      return endpoints.fetchVaultTrashedItemsPage(apiClient, grant, { page, pageSize, signal });
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.next === null
        ? undefined
        : (lastPage.page ?? (typeof lastPageParam === "number" ? lastPageParam : 1)) + 1,
    enabled: enabled && grant !== "",
  });

export const useVaultNamesQuery = (grant: string, query: string, albumId: number | null) =>
  useQuery({
    queryKey: vaultKeys.names(grant, query, albumId),
    queryFn: () => endpoints.fetchVaultNames(apiClient, grant, { query, albumId }),
    enabled: grant !== "",
  });

export const usePullVaultItemMutation = (grant: string, options: MutationErrorOptions = {}) =>
  useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (itemId: number) => endpoints.pullVaultItem(apiClient, itemId, grant),
  });

export const useVaultRoamQuery = (albumId: number | null, exclude: number[], grant: string, videosOnly = false) =>
  useQuery({
    queryKey: videosOnly
      ? ([...vaultRoamKeys.batch(grant, albumId, exclude), "videosOnly"] as const)
      : vaultRoamKeys.batch(grant, albumId, exclude),
    queryFn: () => endpoints.fetchVaultRoam(apiClient, grant, { albumId, exclude, videosOnly }),
    enabled: grant !== "",
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

function useRefreshVault() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: vaultKeys.all });
}

export const useSetVaultPassphraseMutation = (options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (data: { passphrase: string; current_passphrase?: string }) =>
      endpoints.setVaultPassphrase(apiClient, data),
    onSuccess: refresh,
  });
};

export const useUnlockVaultMutation = () =>
  useMutation({
    mutationFn: (credentials: string | { passphrase?: string; gesture?: number[] }) =>
      endpoints.unlockVault(apiClient, credentials),
  });

export const useUpdateVaultGestureMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (data: {
      enabled?: boolean;
      gesture?: number[];
      default_unlock_method?: "passphrase" | "gesture";
      clear?: boolean;
    }) => endpoints.updateVaultGesture(apiClient, data, grant),
    onSuccess: refresh,
  });
};

export const useLockVaultMutation = () => {
  const queryClient = useQueryClient();
  const purge = () => {
    queryClient.removeQueries({ queryKey: vaultKeys.all });
    queryClient.removeQueries({ queryKey: vaultRoamKeys.all });
  };
  return useMutation({
    mutationFn: () => endpoints.lockVault(apiClient),
    onMutate: purge,
    onSettled: purge,
  });
};

export const useCreateVaultAlbumMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (title: string) => endpoints.createVaultAlbum(apiClient, title, grant),
    onSuccess: refresh,
  });
};

export type VaultUploadProgress = { completed: number; total: number; fileName: string };

export const useUploadVaultItemsMutation = (
  albumId: number | null,
  grant: string,
  options: MutationErrorOptions = {}
) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: async (args: {
      files: File[];
      targetFolder?: string;
      onProgress?: (progress: VaultUploadProgress) => void;
    }) => {
      let completed = 0;
      let nextIndex = 0;
      const total = args.files.length;
      if (total === 0) return 0;
      args.onProgress?.({ completed: 0, total, fileName: args.files[0]?.name ?? "" });

      const worker = async () => {
        while (nextIndex < total) {
          const current = nextIndex;
          nextIndex += 1;
          const file = args.files[current];
          if (!file) continue;
          await endpoints.uploadVaultItem(apiClient, albumId, file, grant, args.targetFolder);
          completed += 1;
          args.onProgress?.({ completed, total, fileName: file.name });
        }
      };

      const concurrency = Math.min(vaultUploadConcurrencyForTier(), total);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return completed;
    },
    onSuccess: refresh,
  });
};

export const useTrashVaultItemsMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (args: { itemIds: number[]; trashed: boolean }) =>
      endpoints.trashVaultItems(apiClient, args.itemIds, args.trashed, grant),
    onSuccess: refresh,
  });
};

export const useMoveOutVaultItemsMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const queryClient = useQueryClient();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (itemIds: number[]) => endpoints.moveOutVaultItems(apiClient, itemIds, grant),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      void queryClient.invalidateQueries({ queryKey: albumKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.counts() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.photoMonthCounts() });
    },
  });
};

export const usePurgeVaultItemsMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const queryClient = useQueryClient();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (itemIds: number[]) => endpoints.purgeVaultItems(apiClient, itemIds, grant),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.counts() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.photoMonthCounts() });
    },
  });
};

export const useDeleteVaultItemMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (itemId: number) => endpoints.deleteVaultItem(apiClient, itemId, grant),
    onSuccess: refresh,
  });
};

export const useDeleteVaultItemsMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: async (itemIds: number[]) => {
      for (const itemId of itemIds) {
        await endpoints.deleteVaultItem(apiClient, itemId, grant);
      }
      return itemIds.length;
    },
    onSuccess: refresh,
  });
};

export const useDeleteVaultAlbumMutation = (grant: string, options: MutationErrorOptions = {}) => {
  const refresh = useRefreshVault();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (albumId: number) => endpoints.deleteVaultAlbum(apiClient, albumId, grant),
    onSuccess: refresh,
  });
};

export const useImportToVaultMutation = (options: MutationErrorOptions = {}) => {
  const queryClient = useQueryClient();
  return useMutation({
    meta: mutationErrorMeta(options),
    mutationFn: (data: { albumId: number | null; selection: PhotoSelection; grant: string }) => {
      const [imageHashes, selectAll] = selectionArgs(data.selection);
      return endpoints.importVaultPhotos(apiClient, data.albumId, imageHashes, data.grant, selectAll);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoKeys.all });
      void queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      void queryClient.invalidateQueries({ queryKey: albumKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.counts() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.photoMonthCounts() });
    },
  });
};
