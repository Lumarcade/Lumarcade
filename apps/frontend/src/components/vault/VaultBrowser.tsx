import { vaultKeys, type VaultMediaFilter, type VaultSortField, type VaultSortOrder } from "@librephotos/api-client";
import { Alert, Progress, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks";
import {
  useCreateVaultAlbumMutation,
  useDeleteVaultAlbumMutation,
  useMoveOutVaultItemsMutation,
  usePurgeVaultItemsMutation,
  useTrashVaultItemsMutation,
  useVaultAlbumsQuery,
  useVaultItemsInfiniteQuery,
  useVaultNamesQuery,
  useVaultThumbStatusQuery,
  useVaultTrashedItemsInfiniteQuery,
} from "../../api_client/vault/hooks";
import { isPrivateDoor } from "../../util/privateDoor";
import { useOptionalPrivacyVeil } from "../privacy/PrivacyVeilContext";
import { PrivateDoorCovered } from "../privacy/PrivateDoorGuard";
import { useVaultOverlayState } from "./useVaultOverlayState";
import { mergeVaultPages, VaultGridContent, VaultModals, VaultSelectionOverlay } from "./VaultBrowserOverlays";
import { VaultNameLookupPanel } from "./VaultNameLookupPanel";
import { VaultRoamPanel } from "./VaultRoamPanel";
import { VaultSandboxOverlays } from "./VaultSandboxOverlays";
import { VaultToolbar, type VaultBrowseMode, type VaultGridDensity, type VaultView } from "./VaultToolbar";

const DEFAULT_SECONDS = 5;

function useVaultShielded(grant: string) {
  const veiled = useOptionalPrivacyVeil()?.veiled ?? false;
  const doorCovered = useContext(PrivateDoorCovered);
  return veiled || doorCovered || !grant;
}

function useVaultToolLink(shielded: boolean, setActiveTool: (tool: "ocr" | "review" | "duplicates" | "swipe") => void) {
  const router = useRouter();
  useEffect(() => {
    if (shielded || !isPrivateDoor()) return;
    const url = new URL(window.location.href);
    const tool = url.searchParams.get("tool");
    if (tool !== "ocr" && tool !== "review" && tool !== "duplicates" && tool !== "swipe") return;
    setActiveTool(tool);
    url.searchParams.delete("tool");
    router.history.replace(`${url.pathname}${url.search}${url.hash}`);
  }, [shielded, router, setActiveTool]);
}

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
      void queryClient.invalidateQueries({ queryKey: vaultKeys.allItemsPages(grant) });
      if (selectedAlbumId !== null) {
        void queryClient.invalidateQueries({ queryKey: vaultKeys.items(selectedAlbumId, grant) });
        void queryClient.invalidateQueries({ queryKey: vaultKeys.itemsPages(selectedAlbumId, grant) });
      }
      void queryClient.invalidateQueries({ queryKey: vaultKeys.trashedItems(grant) });
      void queryClient.invalidateQueries({ queryKey: vaultKeys.trashedItemsPages(grant) });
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

function useVaultListData(
  grant: string,
  view: VaultView,
  browseMode: VaultBrowseMode,
  mediaFilter: VaultMediaFilter,
  sortBy: VaultSortField,
  sortOrder: VaultSortOrder
) {
  const selectedAlbumId = typeof view === "number" ? view : null;
  const inTrash = view === "trash";
  const gridModeActive = browseMode === "grid" || inTrash;
  const listOptions = { mediaType: mediaFilter, sort: sortBy, order: sortOrder };
  const allNames = useVaultNamesQuery(grant, "", null);
  const allItems = useVaultItemsInfiniteQuery(
    null,
    grant,
    listOptions,
    gridModeActive && !inTrash && selectedAlbumId === null
  );
  const trashedItems = useVaultTrashedItemsInfiniteQuery(grant, inTrash);
  const albumItems = useVaultItemsInfiniteQuery(
    selectedAlbumId,
    grant,
    listOptions,
    gridModeActive && !inTrash && selectedAlbumId !== null
  );
  const activeQuery = inTrash ? trashedItems : selectedAlbumId === null ? allItems : albumItems;
  const itemList = useMemo(() => mergeVaultPages(activeQuery.data?.pages), [activeQuery.data?.pages]);
  return {
    selectedAlbumId,
    inTrash,
    activeQuery,
    itemList,
    activeTotal: activeQuery.data?.pages[0]?.count ?? itemList.length,
    totalCount: allItems.data?.pages[0]?.count ?? allNames.data?.count ?? 0,
    trashCount: trashedItems.data?.pages[0]?.count ?? null,
  };
}

export function VaultBrowser({ grant, onLock }: Readonly<{ grant: string; onLock: () => void }>) {
  const { t } = useTranslation();
  const shielded = useVaultShielded(grant);

  const [view, setView] = useState<VaultView>("all");
  const [browseMode, setBrowseMode] = useState<VaultBrowseMode>("names");
  const [mediaFilter, setMediaFilter] = useState<VaultMediaFilter>("all");
  const [sortBy, setSortBy] = useState<VaultSortField>("created_at");
  const [sortOrder, setSortOrder] = useState<VaultSortOrder>("desc");
  const [density, setDensity] = useState<VaultGridDensity>("normal");
  const [uploadedCount, setUploadedCount] = useState<number | null>(null);
  const [roaming, setRoaming] = useState(false);
  const [newAlbumOpen, { open: openNewAlbum, close: closeNewAlbum }] = useDisclosure(false);
  const [newAlbumTitle, setNewAlbumTitle] = useState("");
  const [uploadOpen, { open: openUpload, close: closeUpload }] = useDisclosure(false);
  const [passphraseOpen, { open: openPassphrase, close: closePassphrase }] = useDisclosure(false);
  const { data: userDetails } = useCurrentUserSelfDetailsQuery();
  const secondsPerItem = userDetails?.slideshow_interval ?? DEFAULT_SECONDS;
  const o = useVaultOverlayState(shielded);

  useVaultToolLink(shielded, o.setActiveTool);
  const { selectedAlbumId, inTrash, activeQuery, itemList, activeTotal, totalCount, trashCount } = useVaultListData(
    grant,
    view,
    browseMode,
    mediaFilter,
    sortBy,
    sortOrder
  );
  const albums = useVaultAlbumsQuery(grant);
  const pendingThumbs = useVaultPendingThumbs(grant, selectedAlbumId);

  const createAlbum = useCreateVaultAlbumMutation(grant, { reportsErrors: true });
  const trashItems = useTrashVaultItemsMutation(grant, { reportsErrors: true });
  const moveOutItems = useMoveOutVaultItemsMutation(grant, { reportsErrors: true });
  const purgeItems = usePurgeVaultItemsMutation(grant, { reportsErrors: true });
  const deleteAlbum = useDeleteVaultAlbumMutation(grant, { reportsErrors: true });

  const albumList = albums.data ?? [];
  const selectedAlbum = albumList.find(album => album.id === selectedAlbumId);
  const batchBusy = trashItems.isPending || moveOutItems.isPending || purgeItems.isPending;

  const switchView = (next: VaultView) => {
    setView(next);
    o.clear();
    setUploadedCount(null);
    setRoaming(false);
  };

  const toggleSelect = (id: number) => {
    o.setPreviewId(null);
    o.setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => o.setSelectedIds(new Set());
  const stepViewer = () => {
    const remaining = itemList.length - 1;
    o.setViewerIndex(remaining === 0 ? null : Math.min(o.viewerIndex ?? 0, remaining - 1));
  };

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
        mediaFilter={mediaFilter}
        sortBy={sortBy}
        sortOrder={sortOrder}
        density={density}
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
          o.clear();
        }}
        onMediaFilter={setMediaFilter}
        onSortBy={setSortBy}
        onToggleSortOrder={() => setSortOrder(prev => (prev === "asc" ? "desc" : "asc"))}
        onDensity={setDensity}
        onOpenTool={tool => {
          o.setPreviewId(null);
          o.setActiveTool(tool);
        }}
        onNewAlbum={openNewAlbum}
        onUpload={openUpload}
        onToggleRoam={() => {
          o.clear();
          setRoaming(previous => !previous);
        }}
        onPlay={() => {
          o.setPreviewId(null);
          o.setPlaying(true);
          o.setViewerIndex(0);
        }}
        onDeleteAlbum={() => {
          if (selectedAlbumId !== null) {
            deleteAlbum.mutate(selectedAlbumId, { onSuccess: () => switchView("all") });
          }
        }}
        onChangePassphrase={openPassphrase}
      />

      <VaultStatusBanners
        batchBusy={batchBusy}
        selectedCount={o.selectedIds.size}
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
            o.setPlaying(false);
          }}
          onTrashItem={item => trashItems.mutate({ itemIds: [item.id], trashed: true })}
          onMoveOutItem={item => moveOutItems.mutate([item.id])}
          onOpenWatermark={o.setWatermarkItem}
          onOpenAIRestore={o.setRestoreItem}
        />
      ) : browseMode === "names" && !inTrash ? (
        <VaultNameLookupPanel
          grant={grant}
          albumId={selectedAlbumId}
          movingOut={moveOutItems.isPending}
          onMoveOut={id => moveOutItems.mutate([id])}
          onPulledItem={o.setPulledItem}
        />
      ) : (
        <VaultGridContent
          isError={activeQuery.isError}
          isPending={activeQuery.isPending}
          inTrash={inTrash}
          isAllView={view === "all"}
          itemList={itemList}
          activeTotal={activeTotal}
          selectedIds={o.selectedIds}
          selectionMode={o.selectionMode}
          previewId={o.previewId}
          density={density}
          hasNextPage={Boolean(activeQuery.hasNextPage)}
          isFetchingNextPage={Boolean(activeQuery.isFetchingNextPage)}
          onRetry={() => void activeQuery.refetch()}
          onPreviewStart={o.setPreviewId}
          onPreviewStop={id => o.setPreviewId(cur => (cur === id ? null : cur))}
          onToggleSelect={toggleSelect}
          onOpenIndex={index => {
            o.setPreviewId(null);
            o.setPlaying(false);
            o.setViewerIndex(index);
          }}
          onLoadMore={() => void activeQuery.fetchNextPage()}
        />
      )}

      <VaultSelectionOverlay
        count={o.selectedIds.size}
        total={itemList.length}
        inTrash={inTrash}
        busy={batchBusy}
        onToggleAll={() =>
          o.setSelectedIds(o.selectedIds.size === itemList.length ? new Set() : new Set(itemList.map(i => i.id)))
        }
        onMoveOut={() => moveOutItems.mutate([...o.selectedIds], { onSuccess: clearSelection })}
        onTrash={() => trashItems.mutate({ itemIds: [...o.selectedIds], trashed: true }, { onSuccess: clearSelection })}
        onRestore={() =>
          trashItems.mutate({ itemIds: [...o.selectedIds], trashed: false }, { onSuccess: clearSelection })
        }
        onPurge={() => purgeItems.mutate([...o.selectedIds], { onSuccess: clearSelection })}
        onClear={clearSelection}
      />

      <VaultSandboxOverlays
        shielded={shielded}
        grant={grant}
        selectedAlbumId={selectedAlbumId}
        itemList={itemList}
        viewerIndex={o.viewerIndex}
        inTrash={inTrash}
        batchBusy={batchBusy}
        playing={o.playing}
        secondsPerItem={secondsPerItem}
        pulledItem={o.pulledItem}
        watermarkItem={o.watermarkItem}
        restoreItem={o.restoreItem}
        activeTool={o.activeTool}
        onCloseViewer={() => {
          o.setViewerIndex(null);
          o.setPlaying(false);
        }}
        onViewerIndex={o.setViewerIndex}
        onDeleteViewer={item =>
          inTrash
            ? purgeItems.mutate([item.id], { onSuccess: stepViewer })
            : trashItems.mutate({ itemIds: [item.id], trashed: true }, { onSuccess: stepViewer })
        }
        onMoveOutItem={item => moveOutItems.mutate([item.id], { onSuccess: stepViewer })}
        onRestoreItem={item => trashItems.mutate({ itemIds: [item.id], trashed: false }, { onSuccess: stepViewer })}
        onPlayingChange={o.setPlaying}
        onClosePulled={() => o.setPulledItem(null)}
        onOpenWatermark={o.setWatermarkItem}
        onCloseWatermark={() => o.setWatermarkItem(null)}
        onOpenAIRestore={o.setRestoreItem}
        onCloseAIRestore={() => o.setRestoreItem(null)}
        onCloseTool={() => o.setActiveTool(null)}
        onOpenFromOcr={item => {
          o.setActiveTool(null);
          o.setPulledItem(item);
        }}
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
