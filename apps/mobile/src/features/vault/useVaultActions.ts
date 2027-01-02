import { useCallback, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import { useTranslation } from "react-i18next";
import {
  endpoints,
  Media,
  type ApiClient,
  type PigPhoto,
  type VaultItem,
} from "@librephotos/api-client";
import type { SelectionBarAction } from "@/components/SelectionActionBar";
import type { MediaSourceContextValue } from "@/features/mediaSource/MediaSourceContext";
import type { ReelsBatchRequest } from "@/features/reels/useReelsQueue";
import {
  VAULT_GRANT_TTL_MS,
  VAULT_PLAYBACK_IDLE_TIMEOUT_MS,
} from "@/features/vault/privateDoor";
import type { VaultScope } from "@/features/vault/useVaultBrowserData";

export function toReelsPhoto(item: VaultItem): PigPhoto {
  const id = String(item.id);
  return {
    id,
    image_hash: id,
    aspectRatio: 0.56,
    type: Media.VIDEO,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    date: item.created_at,
    location: item.name,
  };
}

export type UseVaultActionsOptions = {
  privateClient: ApiClient;
  grantRef: { current: string | null };
  mountedRef: { current: boolean };
  scope: VaultScope;
  inTrash: boolean;
  mediaSource: MediaSourceContextValue;
  selectedIds: number[];
  clearSelection: () => void;
  removeIdsFromState: (ids: readonly number[]) => void;
  renewSessionWindow: (ttlMs: number) => void;
  handleApiError: (error: unknown, opts?: { allowRetry?: boolean }) => void;
  clearMemoryImageCache: () => void;
  setErrorMessage: (message: string | null) => void;
  setNoticeMessage: (message: string | null) => void;
  setReelsOpen: (open: boolean) => void;
};

/**
 * Handles vault mutations (trash/restore/move-out/purge), selection bar action
 * descriptors, and ephemeral Private Reels roaming backed by port 8001.
 */
export function useVaultActions({
  privateClient,
  grantRef,
  mountedRef,
  scope,
  inTrash,
  mediaSource,
  selectedIds,
  clearSelection,
  removeIdsFromState,
  renewSessionWindow,
  handleApiError,
  clearMemoryImageCache,
  setErrorMessage,
  setNoticeMessage,
  setReelsOpen,
}: UseVaultActionsOptions) {
  const { t } = useTranslation();
  const [actionBusy, setActionBusy] = useState(false);
  const reelsItemsMapRef = useRef<Map<string, VaultItem>>(new Map());

  const pruneReelsItems = useCallback((ids: readonly number[]) => {
    for (const id of ids) {
      reelsItemsMapRef.current.delete(String(id));
    }
  }, []);

  const runTrashItems = useCallback(
    async (ids: number[], trashed: boolean): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.trashVaultItems(privateClient, ids, trashed, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        pruneReelsItems(ids);
        clearSelection();
        setNoticeMessage(
          t(trashed ? "vault.actionDoneTrash" : "vault.actionDoneRestore", { count: ids.length })
        );
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [
      clearSelection,
      grantRef,
      handleApiError,
      mountedRef,
      privateClient,
      pruneReelsItems,
      removeIdsFromState,
      renewSessionWindow,
      setErrorMessage,
      setNoticeMessage,
      t,
    ]
  );

  const runMoveOut = useCallback(
    async (ids: number[]): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.moveOutVaultItems(privateClient, ids, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        pruneReelsItems(ids);
        clearSelection();
        setNoticeMessage(t("vault.actionDoneMoveOut", { count: ids.length }));
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [
      clearSelection,
      grantRef,
      handleApiError,
      mountedRef,
      privateClient,
      pruneReelsItems,
      removeIdsFromState,
      renewSessionWindow,
      setErrorMessage,
      setNoticeMessage,
      t,
    ]
  );

  const runPurge = useCallback(
    async (ids: number[]): Promise<boolean> => {
      const activeGrant = grantRef.current;
      if (!activeGrant || ids.length === 0) return false;
      setActionBusy(true);
      setErrorMessage(null);
      try {
        await endpoints.purgeVaultItems(privateClient, ids, activeGrant);
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        removeIdsFromState(ids);
        pruneReelsItems(ids);
        clearSelection();
        setNoticeMessage(t("vault.actionDonePurge", { count: ids.length }));
        renewSessionWindow(VAULT_GRANT_TTL_MS);
        return true;
      } catch (error: unknown) {
        if (!mountedRef.current || grantRef.current !== activeGrant) return false;
        handleApiError(error);
        return false;
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [
      clearSelection,
      grantRef,
      handleApiError,
      mountedRef,
      privateClient,
      pruneReelsItems,
      removeIdsFromState,
      renewSessionWindow,
      setErrorMessage,
      setNoticeMessage,
      t,
    ]
  );

  const confirmMoveOut = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      Alert.alert(
        t("vault.confirmMoveOutTitle"),
        t("vault.confirmMoveOutMessage", { count: ids.length }),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("vault.actionMoveOut"), onPress: () => void runMoveOut(ids) },
        ]
      );
    },
    [runMoveOut, t]
  );

  const confirmPurge = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      Alert.alert(
        t("vault.confirmPurgeTitle"),
        t("vault.confirmPurgeMessage", { count: ids.length }),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("vault.actionPurge"), style: "destructive", onPress: () => void runPurge(ids) },
        ]
      );
    },
    [runPurge, t]
  );

  const fetchVaultReelsBatch = useCallback(
    async (req: ReelsBatchRequest): Promise<PigPhoto[]> => {
      const activeGrant = grantRef.current;
      if (!activeGrant) return [];
      const albumId = typeof scope === "number" ? scope : null;
      const exclude = req.exclude.map(Number).filter((n) => Number.isFinite(n));
      const drawn = await endpoints.fetchVaultRoam(privateClient, activeGrant, {
        albumId,
        count: req.count,
        videosOnly: true,
        exclude,
      });
      if (!mountedRef.current || grantRef.current !== activeGrant) return [];
      renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
      for (const v of drawn) {
        reelsItemsMapRef.current.set(String(v.id), v);
      }
      return drawn.map(toReelsPhoto);
    },
    [grantRef, mountedRef, privateClient, renewSessionWindow, scope]
  );

  const resolveReelsVideoUri = useCallback(
    (photo: PigPhoto) => {
      const item = reelsItemsMapRef.current.get(photo.id);
      return item ? (mediaSource.resolveMediaUri(item.file_url, "video") ?? "") : "";
    },
    [mediaSource]
  );

  const resolveReelsPosterUri = useCallback(
    (photo: PigPhoto) => {
      const item = reelsItemsMapRef.current.get(photo.id);
      return item && item.has_thumb && item.thumb_url
        ? (mediaSource.resolveThumbUri(item.thumb_url) ?? "")
        : "";
    },
    [mediaSource]
  );

  const handleCloseReels = useCallback(() => {
    setReelsOpen(false);
    reelsItemsMapRef.current.clear();
    clearMemoryImageCache();
    if (grantRef.current) {
      renewSessionWindow(VAULT_GRANT_TTL_MS);
    }
  }, [clearMemoryImageCache, grantRef, renewSessionWindow, setReelsOpen]);

  const resetActionsUi = useCallback(() => {
    reelsItemsMapRef.current.clear();
    if (!mountedRef.current) return;
    setActionBusy(false);
  }, [mountedRef]);

  const selectionActions = useMemo<SelectionBarAction[]>(() => {
    if (inTrash) {
      return [
        {
          key: "restore",
          testID: "vault-action-restore",
          label: t("vault.actionRestore"),
          icon: "restore",
          disabled: actionBusy,
          onPress: () => void runTrashItems(selectedIds, false),
        },
        {
          key: "purge",
          testID: "vault-action-purge",
          label: t("vault.actionPurge"),
          icon: "deleteForever",
          destructive: true,
          disabled: actionBusy,
          onPress: () => confirmPurge(selectedIds),
        },
      ];
    }
    return [
      {
        key: "move-out",
        testID: "vault-action-move-out",
        label: t("vault.actionMoveOut"),
        icon: "leave",
        disabled: actionBusy,
        onPress: () => confirmMoveOut(selectedIds),
      },
      {
        key: "trash",
        testID: "vault-action-trash",
        label: t("vault.actionTrash"),
        icon: "trash",
        destructive: true,
        disabled: actionBusy,
        onPress: () => void runTrashItems(selectedIds, true),
      },
    ];
  }, [actionBusy, confirmMoveOut, confirmPurge, inTrash, runTrashItems, selectedIds, t]);

  return {
    actionBusy,
    selectionActions,
    runTrashItems,
    confirmMoveOut,
    confirmPurge,
    fetchVaultReelsBatch,
    resolveReelsVideoUri,
    resolveReelsPosterUri,
    handleCloseReels,
    resetActionsUi,
  };
}
