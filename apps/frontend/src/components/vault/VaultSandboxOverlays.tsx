import type { VaultItem } from "@librephotos/api-client";
import { VaultAIRestoreModal } from "./VaultAIRestoreModal";
import { VaultGridViewer, VaultPulledViewer } from "./VaultBrowserOverlays";
import { VaultDuplicatesModal } from "./VaultDuplicatesModal";
import { VaultOcrModal } from "./VaultOcrModal";
import { VaultReviewModal } from "./VaultReviewModal";
import { VaultSwipeCleanupModal } from "./VaultSwipeCleanupModal";
import type { VaultToolKind } from "./VaultToolbar";
import { VaultWatermarkModal } from "./VaultWatermarkModal";

/** All sensitive viewers and sandbox tool modals: unmounted immediately when shielded/locked. */
export function VaultSandboxOverlays({
  shielded,
  grant,
  selectedAlbumId,
  itemList,
  viewerIndex,
  inTrash,
  batchBusy,
  playing,
  secondsPerItem,
  pulledItem,
  watermarkItem,
  restoreItem,
  activeTool,
  onCloseViewer,
  onViewerIndex,
  onDeleteViewer,
  onMoveOutItem,
  onRestoreItem,
  onPlayingChange,
  onClosePulled,
  onOpenWatermark,
  onCloseWatermark,
  onOpenAIRestore,
  onCloseAIRestore,
  onCloseTool,
  onOpenFromOcr,
}: Readonly<{
  shielded: boolean;
  grant: string;
  selectedAlbumId: number | null;
  itemList: VaultItem[];
  viewerIndex: number | null;
  inTrash: boolean;
  batchBusy: boolean;
  playing: boolean;
  secondsPerItem: number;
  pulledItem: VaultItem | null;
  watermarkItem: VaultItem | null;
  restoreItem: VaultItem | null;
  activeTool: VaultToolKind | null;
  onCloseViewer: () => void;
  onViewerIndex: (index: number) => void;
  onDeleteViewer: (item: VaultItem) => void;
  onMoveOutItem: (item: VaultItem) => void;
  onRestoreItem: (item: VaultItem) => void;
  onPlayingChange: (playing: boolean) => void;
  onClosePulled: () => void;
  onOpenWatermark: (item: VaultItem) => void;
  onCloseWatermark: () => void;
  onOpenAIRestore: (item: VaultItem) => void;
  onCloseAIRestore: () => void;
  onCloseTool: () => void;
  onOpenFromOcr: (item: VaultItem) => void;
}>) {
  if (shielded) return null;
  return (
    <>
      <VaultGridViewer
        itemList={itemList}
        viewerIndex={viewerIndex}
        inTrash={inTrash}
        batchBusy={batchBusy}
        playing={playing}
        secondsPerItem={secondsPerItem}
        onClose={onCloseViewer}
        onIndex={onViewerIndex}
        onDelete={onDeleteViewer}
        onMoveOut={onMoveOutItem}
        onRestore={onRestoreItem}
        onOpenWatermark={onOpenWatermark}
        onOpenAIRestore={onOpenAIRestore}
        onPlayingChange={onPlayingChange}
      />
      <VaultPulledViewer
        item={pulledItem}
        secondsPerItem={secondsPerItem}
        deleting={batchBusy}
        onClose={onClosePulled}
        onMoveOut={onMoveOutItem}
        onOpenWatermark={onOpenWatermark}
        onOpenAIRestore={onOpenAIRestore}
      />
      {watermarkItem ? (
        <VaultWatermarkModal opened onClose={onCloseWatermark} item={watermarkItem} grant={grant} />
      ) : null}
      <VaultAIRestoreModal opened={restoreItem !== null} onClose={onCloseAIRestore} item={restoreItem} grant={grant} />
      <VaultDuplicatesModal opened={activeTool === "duplicates"} onClose={onCloseTool} grant={grant} />
      <VaultSwipeCleanupModal opened={activeTool === "swipe"} onClose={onCloseTool} grant={grant} />
      <VaultOcrModal
        opened={activeTool === "ocr"}
        onClose={onCloseTool}
        grant={grant}
        albumId={selectedAlbumId}
        onOpenItem={onOpenFromOcr}
      />
      <VaultReviewModal
        opened={activeTool === "review"}
        onClose={onCloseTool}
        grant={grant}
        albumId={selectedAlbumId}
      />
    </>
  );
}
