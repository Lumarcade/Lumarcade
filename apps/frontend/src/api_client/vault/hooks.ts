import {
  albumKeys,
  endpoints,
  photoGridKeys,
  photoKeys,
  pollWhile,
  statsKeys,
  vaultKeys,
  vaultRoamKeys,
} from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { vaultUploadConcurrencyForTier } from "../../util/performanceTier";
import { apiClient } from "../api";
import { mutationErrorMeta, type MutationErrorOptions } from "../mutationErrors";
import { selectionArgs, type PhotoSelection } from "../photos/photoSelection";

/**
 * The private space. The grant token from an unlock is kept in component state
 * only: it is never written to storage, so a reload locks the space again.
 */

export const fetchPrivateDoorStatus = () => endpoints.fetchVaultStatus(apiClient);

export const useVaultStatusQuery = (grant: string, enabled: boolean) =>
  useQuery({
    queryKey: vaultKeys.status(grant),
    queryFn: () => endpoints.fetchVaultStatus(apiClient, grant || undefined),
    enabled,
    // The grant expires server-side; asking again keeps the badge honest.
    staleTime: 30_000,
  });

const thumbStatusRefetchInterval = pollWhile<{ pending: number }>(data => data.pending > 0, false);

/** Polls pending background vault thumbnail jobs while any are queued/running. */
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

/**
 * The items on screen: one album's, or every album's when `albumId` is null
 * (the "All" view, 1.6.0.27). The tiles draw the server-made stills, so this
 * asks for a list of a few kilobytes per item, never for the items themselves.
 */
export const useVaultItemsQuery = (albumId: number | null, grant: string) =>
  useQuery({
    queryKey: albumId === null ? vaultKeys.allItems(grant) : vaultKeys.items(albumId, grant),
    queryFn: () =>
      albumId === null
        ? endpoints.fetchVaultItems(apiClient, grant)
        : endpoints.fetchVaultAlbumItems(apiClient, albumId, grant),
    enabled: grant !== "",
  });

export const useVaultTrashedItemsQuery = (grant: string) =>
  useQuery({
    queryKey: vaultKeys.trashedItems(grant),
    queryFn: () => endpoints.fetchVaultTrashedItems(apiClient, grant),
    enabled: grant !== "",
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

/**
 * A random batch of the space, or of one album. A batch is a snapshot: opening the roam draws
 * one, "a new batch" is a new key, and an invalidation elsewhere never redraws what is on screen.
 */
export const useVaultRoamQuery = (albumId: number | null, exclude: number[], grant: string) =>
  useQuery({
    queryKey: vaultRoamKeys.batch(grant, albumId, exclude),
    queryFn: () => endpoints.fetchVaultRoam(apiClient, grant, { albumId, exclude }),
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

/**
 * Files into one album, one request each and in order (a phone's camera roll
 * is several files, and the server reads one upload at a time). Resolves to
 * how many went in, so the page can say so.
 */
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

/**
 * Library photos into one album, by reference (2026-12-04): the photos leave the library's lists
 * and the private space shows their files, which never move.
 */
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
