import type { VaultItem } from "@librephotos/api-client";
import { Alert, Progress, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import React, { useEffect, useState } from "react";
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
  useVaultTrashedItemsQuery,
} from "../../api_client/vault/hooks";
import classes from "./VaultBrowser.module.css";
import { VaultItemTile } from "./VaultItemTile";
import { VaultRoamPanel } from "./VaultRoamPanel";
import { NewVaultAlbumModal, VaultPassphraseModal, VaultSelectionBar } from "./VaultSelectionBar";
import { VaultToolbar, type VaultView } from "./VaultToolbar";
import { VaultUploadModal } from "./VaultUploadModal";
import { VaultViewer } from "./VaultViewer";

/** What continuous play uses when the account has no slideshow interval of its own. */
const DEFAULT_SECONDS = 5;

/**
 * The unlocked private space: opens straight into a native-style 1:1 square photo grid with
 * optional sub-albums, its own protected trash tab, folder-aware uploads with progress, move-out
 * back to the main library, a random roam, and continuous play through what is on screen.
 */
export function VaultBrowser({ grant, onLock }: Readonly<{ grant: string; onLock: () => void }>) {
  const { t } = useTranslation();
  const [view, setView] = useState<VaultView>("all");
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
  const allItems = useVaultItemsQuery(null, grant);
  const trashedItems = useVaultTrashedItemsQuery(grant);
  const albumItems = useVaultItemsQuery(selectedAlbumId, grant);
  const activeQuery = inTrash ? trashedItems : selectedAlbumId === null ? allItems : albumItems;

  const createAlbum = useCreateVaultAlbumMutation(grant, { reportsErrors: true });
  const trashItems = useTrashVaultItemsMutation(grant, { reportsErrors: true });
  const moveOutItems = useMoveOutVaultItemsMutation(grant, { reportsErrors: true });
  const purgeItems = usePurgeVaultItemsMutation(grant, { reportsErrors: true });
  const deleteAlbum = useDeleteVaultAlbumMutation(grant, { reportsErrors: true });

  const albumList = albums.data ?? [];
  const itemList = activeQuery.data ?? [];
  const totalCount = allItems.data?.length ?? 0;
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
    setViewerIndex(null);
    setPreviewId(null);
    setSelectedIds(new Set());
    setUploadedCount(null);
    setRoaming(false);
    setPlaying(false);
  };

  const toggleRoam = () => {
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
        albums={albumList}
        totalCount={totalCount}
        trashCount={trashCount}
        selectedAlbumTitle={selectedAlbum ? selectedAlbum.title : ""}
        inTrash={inTrash}
        roaming={roaming}
        canPlay={itemList.length > 1}
        deletingAlbum={deleteAlbum.isPending}
        onView={switchView}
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

      {batchBusy ? (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">
            {t("vault.processingBatch", { count: Math.max(1, selectedIds.size) })}
          </Text>
          <Progress value={100} animated striped />
        </Stack>
      ) : null}

      {uploadedCount !== null ? (
        <Alert color="green" variant="light" py="xs" withCloseButton onClose={() => setUploadedCount(null)}>
          {t("vault.uploadedCount", { count: uploadedCount })}
        </Alert>
      ) : null}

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
      ) : activeQuery.isPending ? (
        <Text size="sm" c="dimmed" className={classes.empty}>
          {t("vault.loading")}
        </Text>
      ) : itemList.length === 0 ? (
        <Text size="sm" c="dimmed" className={classes.empty}>
          {inTrash ? t("vault.emptyTrash") : view === "all" ? t("vault.emptySpace") : t("vault.emptyAlbum")}
        </Text>
      ) : (
        <div className={classes.grid}>
          {itemList.map((item, index) => (
            <VaultItemTile
              key={item.id}
              item={item}
              selected={selectedIds.has(item.id)}
              selectionMode={selectionMode}
              previewing={previewId === item.id}
              onPreviewStart={setPreviewId}
              onPreviewStop={id => setPreviewId(cur => (cur === id ? null : cur))}
              onToggleSelect={toggleSelect}
              onOpen={() => {
                setPreviewId(null);
                setPlaying(false);
                setViewerIndex(index);
              }}
            />
          ))}
        </div>
      )}

      {selectionMode ? (
        <VaultSelectionBar
          count={selectedIds.size}
          allSelected={selectedIds.size === itemList.length}
          inTrash={inTrash}
          busy={batchBusy}
          onToggleAll={
            selectedIds.size === itemList.length
              ? clearSelection
              : () => setSelectedIds(new Set(itemList.map(i => i.id)))
          }
          onMoveOut={() => moveOutItems.mutate([...selectedIds], { onSuccess: clearSelection })}
          onTrash={() => trashItems.mutate({ itemIds: [...selectedIds], trashed: true }, { onSuccess: clearSelection })}
          onRestore={() =>
            trashItems.mutate({ itemIds: [...selectedIds], trashed: false }, { onSuccess: clearSelection })
          }
          onPurge={() => purgeItems.mutate([...selectedIds], { onSuccess: clearSelection })}
          onClear={clearSelection}
        />
      ) : null}

      {viewerIndex !== null && itemList[viewerIndex] ? (
        <VaultViewer
          items={itemList}
          index={viewerIndex}
          inTrash={inTrash}
          onClose={() => {
            setViewerIndex(null);
            setPlaying(false);
          }}
          onIndex={setViewerIndex}
          onDelete={handleViewerDelete}
          onMoveOut={inTrash ? undefined : item => moveOutItems.mutate([item.id], { onSuccess: stepViewer })}
          onRestore={
            inTrash
              ? item => trashItems.mutate({ itemIds: [item.id], trashed: false }, { onSuccess: stepViewer })
              : undefined
          }
          deleting={batchBusy}
          playing={playing}
          onPlayingChange={setPlaying}
          secondsPerItem={secondsPerItem}
        />
      ) : null}

      <VaultUploadModal
        opened={uploadOpen}
        onClose={closeUpload}
        albumId={selectedAlbumId}
        grant={grant}
        onUploaded={setUploadedCount}
      />

      <NewVaultAlbumModal
        opened={newAlbumOpen}
        onClose={closeNewAlbum}
        title={newAlbumTitle}
        onTitleChange={setNewAlbumTitle}
        loading={createAlbum.isPending}
        onSubmit={submitNewAlbum}
      />

      <VaultPassphraseModal
        opened={passphraseOpen}
        grant={grant}
        onClose={closePassphrase}
        onChanged={() => {
          closePassphrase();
          onLock();
        }}
      />
    </Stack>
  );
}
