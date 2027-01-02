import { StyleSheet, View } from "react-native";
import type { PigPhoto, VaultItem } from "@librephotos/api-client";
import type { MediaSourceContextValue } from "@/features/mediaSource/MediaSourceContext";
import { ReelsScreen } from "@/features/reels/ReelsScreen";
import type { ReelsBatchRequest } from "@/features/reels/useReelsQueue";
import { VaultMediaViewer } from "@/features/vault/VaultMediaViewer";
import type { ViewerState } from "@/features/vault/useVaultBrowserData";

type Props = {
  grant: string | null;
  reelsOpen: boolean;
  viewerState: ViewerState | null;
  inTrash: boolean;
  mediaSource: MediaSourceContextValue;
  actionBusy: boolean;
  fetchVaultReelsBatch: (req: ReelsBatchRequest) => Promise<PigPhoto[]>;
  resolveReelsVideoUri: (photo: PigPhoto) => string;
  resolveReelsPosterUri: (photo: PigPhoto) => string;
  onCloseReels: () => void;
  onCloseViewer: () => void;
  onLock: () => void;
  onPlaybackActivity: () => void;
  onTrashItems: (ids: number[], trashed: boolean) => Promise<boolean>;
  onConfirmMoveOut: (ids: number[]) => void;
  onConfirmPurge: (ids: number[]) => void;
};

/**
 * Fullscreen overlays mounted inside VaultScreen: Private Reels roaming
 * and the zero-cache VaultMediaViewer pager.
 */
export function VaultOverlays({
  grant,
  reelsOpen,
  viewerState,
  inTrash,
  mediaSource,
  actionBusy,
  fetchVaultReelsBatch,
  resolveReelsVideoUri,
  resolveReelsPosterUri,
  onCloseReels,
  onCloseViewer,
  onLock,
  onPlaybackActivity,
  onTrashItems,
  onConfirmMoveOut,
  onConfirmPurge,
}: Props) {
  if (!grant) return null;

  return (
    <>
      {reelsOpen ? (
        <View
          testID="vault-reels-overlay"
          style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", zIndex: 45 }]}
        >
          <ReelsScreen
            disableLocalDb={true}
            allowAddToAlbum={false}
            allowFavorite={false}
            allowOrientationFilter={false}
            cachePolicy={mediaSource.cachePolicy}
            headers={mediaSource.headers}
            customFetcher={fetchVaultReelsBatch}
            resolveVideoUri={resolveReelsVideoUri}
            resolvePosterUri={resolveReelsPosterUri}
            onTrashItem={async (entry) => {
              const ok = await onTrashItems([Number(entry.photo.id)], true);
              if (!ok) throw new Error("vault_trash_failed");
            }}
            onActivity={onPlaybackActivity}
            onClose={onCloseReels}
          />
        </View>
      ) : null}

      {viewerState ? (
        <VaultMediaViewer
          items={viewerState.items}
          initialIndex={viewerState.initialIndex}
          inTrash={inTrash}
          mediaSource={mediaSource}
          busy={actionBusy}
          onClose={onCloseViewer}
          onLock={onLock}
          onActivity={onPlaybackActivity}
          onTrash={(item: VaultItem) => void onTrashItems([item.id], true)}
          onRestore={(item: VaultItem) => void onTrashItems([item.id], false)}
          onMoveOut={(item: VaultItem) => onConfirmMoveOut([item.id])}
          onPurge={(item: VaultItem) => onConfirmPurge([item.id])}
        />
      ) : null}
    </>
  );
}
