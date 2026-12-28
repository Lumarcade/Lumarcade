import { vaultKeys, type VaultItem } from "@librephotos/api-client";
import { Alert, Progress, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks";
import {
  useCreateVaultAlbumMutation,
  useDeleteVaultAlbumMutation,
  useMoveOutVaultItemsMutation,
  usePurgeVaultItemsMutation,
  useTrashVaultItemsMutation,
  useVaultAlbumsQuery,
  useVaultItemsQuery,
  useVaultNamesQuery,
  useVaultThumbStatusQuery,
  useVaultTrashedItemsQuery,
} from "../../api_client/vault/hooks";
import classes from "./VaultBrowser.module.css";
import {
  VaultGridList,
  VaultGridViewer,
  VaultModals,
  VaultPulledViewer,
  VaultSelectionOverlay,
} from "./VaultBrowserOverlays";
import { VaultNameLookupPanel } from "./VaultNameLookupPanel";
import { VaultRoamPanel } from "./VaultRoamPanel";
import { VaultToolbar, type VaultBrowseMode, type VaultView } from "./VaultToolbar";

/** What continuous play uses when the account has no slideshow interval of its own. */
const DEFAULT_SECONDS = 5;

function useVaultPendingThumbs(grant: string, selectedAlbumId: number | null): number {
  const queryClient = useQueryClient();
  const thumbStatus = useVaultThumbStatusQuery(grant, true);
  const pendingThumbs = thumbStatus.data?.pending ?? 0;
  const prevRef = useRef(0);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = pendingThumbs;
    if (prev > 0 && pendingThumbs < prev) {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.allItems(grant) });
      if (selectedAlbumId !== null) {
        void queryClient.invalidateQueries({ queryKey: vaultKeys.items(selectedAlbumId, grant) });
      }
      void queryClient.invalidateQueries({ queryKey: vaultKeys.trashedItems(grant) });
    }
  }, [pendingThumbs, grant, selectedAlbumId, queryClient]);
  return pendingThumbs;
}

function VaultStatusBanners({
  batchBusy,
  selectedCount,
  pendingThumbs,
  uploadedCount,
  onDismissUploaded,
}: Readonly<{
  batchBusy: boolean;
  selectedCount: number;
  pendingThumbs: number;
  uploadedCount: number | null;
  onDismissUploaded: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <>
      {batchBusy ? (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            {t("vault.processingBatch", { count: Math.max(1, selectedCount) })}
          </Text>
          <Progress value={100} animated striped />
        </Stack>
      ) : null}

      {pendingThumbs > 0 ? (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            {t("vault.thumbsGenerating", { count: pendingThumbs })}
          </Text>
          <Progress value={100} animated size="xs" />
        </Stack>
      ) : null}

      {uploadedCount !== null ? (
        <Alert color="green" variant="light" py="xs" withCloseButton onClose={onDismissUploaded}>
          {t("vault.uploadedCount", { count: uploadedCount })}
        </Alert>
      ) : null}
    </>
  );
}

/**
 * The unlocked private space: opens straight into a native-style 1:1 square photo grid with
 * optional sub-albums, its own protected trash tab, folder-aware uploads with progress, move-out
 * back to the main library, a random roam, and continuous play through what is on screen.
 */
export function VaultBrowser({ grant, onLock }: Readonly<{ grant: string; onLock: () => void }>) {
  const { t } = useTranslation();
  const [view, setView] = useState<VaultView>("all");
  const [browseMode, setBrowseMode] = useState<VaultBrowseMode>("names");
  const [pulledItem, setPulledItem] = useState<VaultItem | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [uploadedCount, setUploadedCount] = useState<number | null>(null);
  const [roaming, setRoaming] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [newAlbumOpen, { open: openNewAlbum, close: closeNewAlbum }] = useDisclosure(false);
  const [newAlbumTitle, setNewAlbumTitle] = useState("");
  const [uploadOpen, { open: openUpload, close: closeUpload }] = useDisclosure(false);
  const [passphraseOpen, { open: openPassphrase, close: closePassphrase }] = useDisclosure(false);
  const { data: userDetails } = useCurrentUserSelfDetailsQuery();
  const secondsPerItem = userDetails?.slideshow_interval ?? DEFAULT_SECONDS;

  const selectedAlbumId = typeof view === "number" ? view : null;
  const inTrash = view === "trash";

  const albums = useVaultAlbumsQuery(grant);
  const pendingThumbs = useVaultPendingThumbs(grant, selectedAlbumId);
  const gridModeActive = browseMode === "grid" || inTrash;
  const allNames = useVaultNamesQuery(grant, "", null);
  const allItems = useVaultItemsQuery(null, gridModeActive ? grant : "");
  const trashedItems = useVaultTrashedItemsQuery(grant);
  const albumItems = useVaultItemsQuery(selectedAlbumId, gridModeActive && selectedAlbumId !== null ? grant : "");
  const activeQuery = inTrash ? trashedItems : selectedAlbumId === null ? allItems : albumItems;

  const createAlbum = useCreateVaultAlbumMutation(grant, { reportsErrors: true });
  const trashItems = useTrashVaultItemsMutation(grant, { reportsErrors: true });
  const moveOutItems = useMoveOutVaultItemsMutation(grant, { reportsErrors: true });
  const purgeItems = usePurgeVaultItemsMutation(grant, { reportsErrors: true });
  const deleteAlbum = useDeleteVaultAlbumMutation(grant, { reportsErrors: true });

  const albumList = albums.data ?? [];
  const itemList = activeQuery.data ?? [];
  const totalCount = gridModeActive ? (allItems.data?.length ?? 0) : (allNames.data?.count ?? 0);
  const trashCount = trashedItems.data?.length ?? 0;
  const selectedAlbum = albumList.find(album => album.id === selectedAlbumId);
  const selectionMode = selectedIds.size > 0;
  const batchBusy = trashItems.isPending || moveOutItems.isPending || purgeItems.isPending;

  useEffect(() => {
    if (previewId === null) return;
    const stop = () => setPreviewId(null);
    window.addEventListener("scroll", stop, { passive: true });
    return () => window.removeEventListener("scroll", stop);
  }, [previewId]);

  useEffect(() => {
    if (!selectionMode || viewerIndex !== null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedIds(new Set());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectionMode, viewerIndex]);

  const switchView = (next: VaultView) => {
    setView(next);
    setPulledItem(null);
    setViewerIndex(null);
    setPreviewId(null);
    setSelectedIds(new Set());
    setUploadedCount(null);
    setRoaming(false);
    setPlaying(false);
  };

  const toggleRoam = () => {
    setPulledItem(null);
    setViewerIndex(null);
    setPreviewId(null);
    setSelectedIds(new Set());
    setPlaying(false);
    setRoaming(previous => !previous);
  };

  const startPlayback = () => {
    setPreviewId(null);
    setPlaying(true);
    setViewerIndex(0);
  };

  const toggleSelect = (id: number) => {
    setPreviewId(null);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());
  const toggleAll = () =>
    setSelectedIds(selectedIds.size === itemList.length ? new Set() : new Set(itemList.map(i => i.id)));
  const stepViewer = () => {
    const remaining = itemList.length - 1;
    setViewerIndex(remaining === 0 ? null : Math.min(viewerIndex ?? 0, remaining - 1));
  };

  const handleViewerDelete = (item: VaultItem) =>
    inTrash
      ? purgeItems.mutate([item.id], { onSuccess: stepViewer })
      : trashItems.mutate({ itemIds: [item.id], trashed: true }, { onSuccess: stepViewer });

  const submitNewAlbum = () => {
    const trimmed = newAlbumTitle.trim();
    if (!trimmed) return;
    createAlbum.mutate(trimmed, {
      onSuccess: album => {
        setNewAlbumTitle("");
        closeNewAlbum();
        switchView(album.id);
      },
    });
  };

  return (
    <Stack gap="sm">
      <VaultToolbar
        view={view}
        browseMode={browseMode}
        albums={albumList}
        totalCount={totalCount}
        trashCount={trashCount}
        selectedAlbumTitle={selectedAlbum ? selectedAlbum.title : ""}
        inTrash={inTrash}
        roaming={roaming}
        canPlay={browseMode === "grid" && itemList.length > 1}
        deletingAlbum={deleteAlbum.isPending}
        onView={switchView}
        onBrowseMode={next => {
          setBrowseMode(next);
          setPulledItem(null);
          setViewerIndex(null);
          clearSelection();
          setPlaying(false);
        }}
        onNewAlbum={openNewAlbum}
        onUpload={openUpload}
        onToggleRoam={toggleRoam}
        onPlay={startPlayback}
        onDeleteAlbum={() => {
          if (selectedAlbumId === null) return;
          deleteAlbum.mutate(selectedAlbumId, { onSuccess: () => switchView("all") });
        }}
        onChangePassphrase={openPassphrase}
      />

      <VaultStatusBanners
        batchBusy={batchBusy}
        selectedCount={selectedIds.size}
        pendingThumbs={pendingThumbs}
        uploadedCount={uploadedCount}
        onDismissUploaded={() => setUploadedCount(null)}
      />

      {roaming ? (
        <VaultRoamPanel
          grant={grant}
          albumId={selectedAlbumId}
          albumLabel={selectedAlbum ? selectedAlbum.title : t("vault.all")}
          secondsPerItem={secondsPerItem}
          onExit={() => {
            setRoaming(false);
            setPlaying(false);
          }}
        />
      ) : browseMode === "names" && !inTrash ? (
        <VaultNameLookupPanel
          grant={grant}
          albumId={selectedAlbumId}
          movingOut={moveOutItems.isPending}
          onMoveOut={id => moveOutItems.mutate([id])}
          onPulledItem={item => setPulledItem(item)}
        />
      ) : activeQuery.isPending ? (
        <Text size="sm" c="dimmed" className={classes.empty}>
          {t("vault.loading")}
        </Text>
      ) : itemList.length === 0 ? (
        <Text size="sm" c="dimmed" className={classes.empty}>
          {inTrash ? t("vault.emptyTrash") : view === "all" ? t("vault.emptySpace") : t("vault.emptyAlbum")}
        </Text>
      ) : (
        <VaultGridList
          items={itemList}
          selectedIds={selectedIds}
          selectionMode={selectionMode}
          previewId={previewId}
          onPreviewStart={setPreviewId}
          onPreviewStop={id => setPreviewId(cur => (cur === id ? null : cur))}
          onToggleSelect={toggleSelect}
          onOpenIndex={index => {
            setPreviewId(null);
            setPlaying(false);
            setViewerIndex(index);
          }}
        />
      )}

      <VaultSelectionOverlay
        count={selectedIds.size}
        total={itemList.length}
        inTrash={inTrash}
        busy={batchBusy}
        onToggleAll={toggleAll}
        onMoveOut={() => moveOutItems.mutate([...selectedIds], { onSuccess: clearSelection })}
        onTrash={() => trashItems.mutate({ itemIds: [...selectedIds], trashed: true }, { onSuccess: clearSelection })}
        onRestore={() =>
          trashItems.mutate({ itemIds: [...selectedIds], trashed: false }, { onSuccess: clearSelection })
        }
        onPurge={() => purgeItems.mutate([...selectedIds], { onSuccess: clearSelection })}
        onClear={clearSelection}
      />

      <VaultGridViewer
        itemList={itemList}
        viewerIndex={viewerIndex}
        inTrash={inTrash}
        batchBusy={batchBusy}
        playing={playing}
        secondsPerItem={secondsPerItem}
        onClose={() => {
          setViewerIndex(null);
          setPlaying(false);
        }}
        onIndex={setViewerIndex}
        onDelete={handleViewerDelete}
        onMoveOut={item => moveOutItems.mutate([item.id], { onSuccess: stepViewer })}
        onRestore={item => trashItems.mutate({ itemIds: [item.id], trashed: false }, { onSuccess: stepViewer })}
        onPlayingChange={setPlaying}
      />

      <VaultPulledViewer
        item={pulledItem}
        secondsPerItem={secondsPerItem}
        deleting={batchBusy}
        onClose={() => setPulledItem(null)}
        onMoveOut={item => moveOutItems.mutate([item.id], { onSuccess: () => setPulledItem(null) })}
      />

      <VaultModals
        grant={grant}
        selectedAlbumId={selectedAlbumId}
        uploadOpen={uploadOpen}
        closeUpload={closeUpload}
        setUploadedCount={setUploadedCount}
        newAlbumOpen={newAlbumOpen}
        closeNewAlbum={closeNewAlbum}
        newAlbumTitle={newAlbumTitle}
        setNewAlbumTitle={setNewAlbumTitle}
        creatingAlbum={createAlbum.isPending}
        submitNewAlbum={submitNewAlbum}
        passphraseOpen={passphraseOpen}
        closePassphrase={closePassphrase}
        onLock={onLock}
      />
    </Stack>
  );
}
