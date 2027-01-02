import type { VaultItem, VaultItemPage } from "@librephotos/api-client";
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import classes from "./VaultBrowser.module.css";
import { VaultItemTile } from "./VaultItemTile";
import { NewVaultAlbumModal, VaultPassphraseModal, VaultSelectionBar } from "./VaultSelectionBar";
import type { VaultGridDensity } from "./VaultToolbar";
import { VaultUploadModal } from "./VaultUploadModal";
import { VaultViewer } from "./VaultViewer";

export function mergeVaultPages(pages: VaultItemPage[] | undefined): VaultItem[] {
  if (!pages?.length) return [];
  const seen = new Set<number>();
  const merged: VaultItem[] = [];
  for (const page of pages) {
    for (const item of page.results) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return merged;
}

export function VaultGridContent({
  isError,
  isPending,
  inTrash,
  isAllView,
  itemList,
  activeTotal,
  selectedIds,
  selectionMode,
  previewId,
  density,
  hasNextPage,
  isFetchingNextPage,
  onRetry,
  onPreviewStart,
  onPreviewStop,
  onToggleSelect,
  onOpenIndex,
  onLoadMore,
}: Readonly<{
  isError: boolean;
  isPending: boolean;
  inTrash: boolean;
  isAllView: boolean;
  itemList: VaultItem[];
  activeTotal: number;
  selectedIds: Set<number>;
  selectionMode: boolean;
  previewId: number | null;
  density: VaultGridDensity;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onRetry: () => void;
  onPreviewStart: (id: number) => void;
  onPreviewStop: (id: number) => void;
  onToggleSelect: (id: number) => void;
  onOpenIndex: (index: number) => void;
  onLoadMore: () => void;
}>) {
  const { t } = useTranslation();
  if (isError) {
    return (
      <Alert color="red" variant="light">
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{t("vault.loadError")}</Text>
          <Button size="xs" variant="light" color="red" onClick={onRetry}>
            {t("vault.retryBtn")}
          </Button>
        </Stack>
      </Alert>
    );
  }
  if (isPending) {
    return (
      <Text size="sm" c="dimmed" className={classes.empty}>
        {t("vault.loading")}
      </Text>
    );
  }
  if (itemList.length === 0) {
    return (
      <Text size="sm" c="dimmed" className={classes.empty}>
        {inTrash ? t("vault.emptyTrash") : isAllView ? t("vault.emptySpace") : t("vault.emptyAlbum")}
      </Text>
    );
  }
  return (
    <>
      <VaultGridList
        items={itemList}
        selectedIds={selectedIds}
        selectionMode={selectionMode}
        previewId={previewId}
        density={density}
        onPreviewStart={onPreviewStart}
        onPreviewStop={onPreviewStop}
        onToggleSelect={onToggleSelect}
        onOpenIndex={onOpenIndex}
      />
      <VaultPaginationFooter
        loaded={itemList.length}
        total={activeTotal}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={onLoadMore}
      />
    </>
  );
}

/** Square tile grid for private space items when grid mode is active. */
export function VaultGridList({
  items,
  selectedIds,
  selectionMode,
  previewId,
  density = "normal",
  onPreviewStart,
  onPreviewStop,
  onToggleSelect,
  onOpenIndex,
}: Readonly<{
  items: VaultItem[];
  selectedIds: Set<number>;
  selectionMode: boolean;
  previewId: number | null;
  density?: VaultGridDensity;
  onPreviewStart: (id: number) => void;
  onPreviewStop: (id: number) => void;
  onToggleSelect: (id: number) => void;
  onOpenIndex: (index: number) => void;
}>) {
  return (
    <div className={classes.grid} data-density={density}>
      {items.map((item, index) => (
        <VaultItemTile
          key={item.id}
          item={item}
          selected={selectedIds.has(item.id)}
          selectionMode={selectionMode}
          previewing={previewId === item.id}
          onPreviewStart={onPreviewStart}
          onPreviewStop={onPreviewStop}
          onToggleSelect={onToggleSelect}
          onOpen={() => onOpenIndex(index)}
        />
      ))}
    </div>
  );
}

/** Pagination footer for vault grids with automatic scroll loading and explicit Load more button. */
export function VaultPaginationFooter({
  loaded,
  total,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: Readonly<{
  loaded: number;
  total: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}>) {
  const { t } = useTranslation();
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    if (typeof IntersectionObserver === "undefined") return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: "240px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  if (loaded === 0 && !hasNextPage) return null;

  return (
    <Group justify="center" gap="sm" py="xs" ref={sentinelRef}>
      <Text size="xs" c="dimmed">
        {t("vault.loadedCount", { loaded, total })}
      </Text>
      {hasNextPage ? (
        <Button size="xs" variant="light" loading={isFetchingNextPage} onClick={onLoadMore}>
          {t("vault.loadMore")}
        </Button>
      ) : null}
    </Group>
  );
}

/** Batch selection bar overlay for grid / trash items. */
export function VaultSelectionOverlay({
  count,
  total,
  inTrash,
  busy,
  onToggleAll,
  onMoveOut,
  onTrash,
  onRestore,
  onPurge,
  onClear,
}: Readonly<{
  count: number;
  total: number;
  inTrash: boolean;
  busy: boolean;
  onToggleAll: () => void;
  onMoveOut: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onPurge: () => void;
  onClear: () => void;
}>) {
  if (count === 0) return null;
  return (
    <VaultSelectionBar
      count={count}
      allSelected={count === total}
      inTrash={inTrash}
      busy={busy}
      onToggleAll={onToggleAll}
      onMoveOut={onMoveOut}
      onTrash={onTrash}
      onRestore={onRestore}
      onPurge={onPurge}
      onClear={onClear}
    />
  );
}

/** Full-screen viewer for grid / trash items. */
export function VaultGridViewer({
  itemList,
  viewerIndex,
  inTrash,
  batchBusy,
  playing,
  secondsPerItem,
  onClose,
  onIndex,
  onDelete,
  onMoveOut,
  onRestore,
  onOpenWatermark,
  onOpenAIRestore,
  onPlayingChange,
}: Readonly<{
  itemList: VaultItem[];
  viewerIndex: number | null;
  inTrash: boolean;
  batchBusy: boolean;
  playing: boolean;
  secondsPerItem: number;
  onClose: () => void;
  onIndex: (index: number) => void;
  onDelete: (item: VaultItem) => void;
  onMoveOut: (item: VaultItem) => void;
  onRestore: (item: VaultItem) => void;
  onOpenWatermark?: (item: VaultItem) => void;
  onOpenAIRestore?: (item: VaultItem) => void;
  onPlayingChange: (playing: boolean) => void;
}>) {
  if (viewerIndex === null || !itemList[viewerIndex]) return null;
  return (
    <VaultViewer
      items={itemList}
      index={viewerIndex}
      inTrash={inTrash}
      onClose={onClose}
      onIndex={onIndex}
      onDelete={onDelete}
      onMoveOut={inTrash ? undefined : onMoveOut}
      onRestore={inTrash ? onRestore : undefined}
      onOpenWatermark={inTrash ? undefined : onOpenWatermark}
      onOpenAIRestore={inTrash ? undefined : onOpenAIRestore}
      deleting={batchBusy}
      playing={playing}
      onPlayingChange={onPlayingChange}
      secondsPerItem={secondsPerItem}
    />
  );
}

/** Single-item temporary viewer for pulled-out items: clears on close so nothing lingers. */
export function VaultPulledViewer({
  item,
  secondsPerItem,
  deleting,
  onClose,
  onMoveOut,
  onOpenWatermark,
  onOpenAIRestore,
}: Readonly<{
  item: VaultItem | null;
  secondsPerItem: number;
  deleting: boolean;
  onClose: () => void;
  onMoveOut: (item: VaultItem) => void;
  onOpenWatermark?: (item: VaultItem) => void;
  onOpenAIRestore?: (item: VaultItem) => void;
}>) {
  if (!item) return null;
  return (
    <VaultViewer
      items={[item]}
      index={0}
      inTrash={false}
      onClose={onClose}
      onIndex={() => {}}
      onMoveOut={onMoveOut}
      onOpenWatermark={onOpenWatermark}
      onOpenAIRestore={onOpenAIRestore}
      deleting={deleting}
      playing={false}
      onPlayingChange={() => {}}
      secondsPerItem={secondsPerItem}
    />
  );
}

/** Upload, new-album, and passphrase modals for the private space. */
export function VaultModals({
  grant,
  selectedAlbumId,
  uploadOpen,
  closeUpload,
  setUploadedCount,
  newAlbumOpen,
  closeNewAlbum,
  newAlbumTitle,
  setNewAlbumTitle,
  creatingAlbum,
  submitNewAlbum,
  passphraseOpen,
  closePassphrase,
  onLock,
}: Readonly<{
  grant: string;
  selectedAlbumId: number | null;
  uploadOpen: boolean;
  closeUpload: () => void;
  setUploadedCount: (n: number | null) => void;
  newAlbumOpen: boolean;
  closeNewAlbum: () => void;
  newAlbumTitle: string;
  setNewAlbumTitle: (v: string) => void;
  creatingAlbum: boolean;
  submitNewAlbum: () => void;
  passphraseOpen: boolean;
  closePassphrase: () => void;
  onLock: () => void;
}>) {
  return (
    <>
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
        loading={creatingAlbum}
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
    </>
  );
}
