import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "@librephotos/api-client";
import { Icon } from "@/components/Icon";
import { ScreenHeader } from "@/components/ScreenHeader";
import { SelectionActionBar } from "@/components/SelectionActionBar";
import { TimelineList } from "@/components/TimelineList";
import { MediaSourceProvider } from "@/features/mediaSource/MediaSourceContext";
import {
  VAULT_GRANT_TTL_MS,
  VAULT_PLAYBACK_IDLE_TIMEOUT_MS,
} from "@/features/vault/privateDoor";
import { useVaultActions } from "@/features/vault/useVaultActions";
import {
  useVaultBrowserData,
  type ViewerState,
} from "@/features/vault/useVaultBrowserData";
import {
  useVaultSessionController,
  type UnlockMethod,
} from "@/features/vault/useVaultSessionController";
import { useVaultSelection } from "@/features/vault/useVaultSelection";
import { VaultBrowserHeader } from "@/features/vault/VaultBrowserHeader";
import { VaultLockView } from "@/features/vault/VaultLockView";
import { VaultNameList } from "@/features/vault/VaultNameList";
import { VaultOverlays } from "@/features/vault/VaultOverlays";
import { apiClient, privateDoorApiClient, serverAddress } from "@/lib/apiClient";
import { useTheme } from "@/theme";

type Props = {
  mainClient?: ApiClient;
  privateClient?: ApiClient;
  getServerUrl?: () => string;
};

/**
 * Native in-app private space (port 8001):
 * - Thin orchestrator composing ephemeral session, paginated browser data,
 *   mutation/reels actions, and focused lock/browser/overlay views.
 * - Strictly preserves zero local DB, cachePolicy="none", no prefetch,
 *   single ref-based auto-lock timer, and VaultPrivacyShield cooperation.
 */
export function VaultScreen({
  mainClient = apiClient,
  privateClient = privateDoorApiClient,
  getServerUrl = serverAddress,
}: Props) {
  const { t } = useTranslation();
  const theme = useTheme();

  const [viewerState, setViewerState] = useState<ViewerState | null>(null);
  const [reelsOpen, setReelsOpen] = useState(false);
  const onResetUiRef = useRef<() => void>(() => undefined);

  const viewerOpen = viewerState !== null;

  const {
    active: selectionActive,
    count: selectionCount,
    selectedIds,
    isSelected,
    enter: enterSelection,
    toggle: toggleSelection,
    toggleMany: toggleManySelection,
    selectAll: selectAllSelection,
    clear: clearSelection,
    prune: pruneSelection,
  } = useVaultSelection();

  const session = useVaultSessionController({
    mainClient,
    privateClient,
    getServerUrl,
    isPlaybackActive: viewerOpen || reelsOpen,
    onResetUiRef,
  });

  const browser = useVaultBrowserData({
    privateClient,
    grant: session.grant,
    grantRef: session.grantRef,
    mountedRef: session.mountedRef,
    mediaSource: session.mediaSource,
    renewSessionWindow: session.renewSessionWindow,
    handleApiError: session.handleApiError,
    lockSession: session.lockSession,
    setErrorMessage: session.setErrorMessage,
    setCanRetryLoad: session.setCanRetryLoad,
    setViewerState,
    clearSelection,
    pruneSelection,
  });

  const actions = useVaultActions({
    privateClient,
    grantRef: session.grantRef,
    mountedRef: session.mountedRef,
    scope: browser.scope,
    inTrash: browser.inTrash,
    mediaSource: session.mediaSource,
    selectedIds,
    clearSelection,
    removeIdsFromState: browser.removeIdsFromState,
    renewSessionWindow: session.renewSessionWindow,
    handleApiError: session.handleApiError,
    clearMemoryImageCache: session.clearMemoryImageCache,
    setErrorMessage: session.setErrorMessage,
    setNoticeMessage: session.setNoticeMessage,
    setReelsOpen,
  });

  onResetUiRef.current = () => {
    browser.resetBrowserUi();
    actions.resetActionsUi();
    clearSelection();
    if (session.mountedRef.current) {
      setViewerState(null);
      setReelsOpen(false);
    }
  };

  const {
    clearMemoryImageCache,
    grantRef,
    lockSession,
    renewSessionWindow,
    setErrorMessage,
    setUnlockMode,
  } = session;
  const { bumpPullSeq, debouncedQuery, inTrash, sortedFilteredItems } = browser;

  const closeViewer = useCallback(() => {
    bumpPullSeq();
    setViewerState(null);
    clearMemoryImageCache();
    if (grantRef.current) {
      renewSessionWindow(VAULT_GRANT_TTL_MS);
    }
  }, [bumpPullSeq, clearMemoryImageCache, grantRef, renewSessionWindow]);

  const handleChangeUnlockMode = useCallback(
    (mode: UnlockMethod) => {
      setErrorMessage(null);
      setUnlockMode(mode);
    },
    [setErrorMessage, setUnlockMode]
  );

  const handleGestureTooShort = useCallback(() => {
    setErrorMessage(t("vault.gestureTooShort"));
  }, [setErrorMessage, t]);

  const handleOpenReels = useCallback(() => {
    renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
    setReelsOpen(true);
  }, [renewSessionWindow]);

  const handlePlaybackActivity = useCallback(() => {
    renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
  }, [renewSessionWindow]);

  const handleLockManual = useCallback(() => {
    lockSession("manual");
  }, [lockSession]);

  const handlePressTimelineItem = useCallback(
    (gridItem: { key: string }) => {
      const id = Number(gridItem.key);
      if (selectionActive) {
        toggleSelection(id);
        return;
      }
      const index = sortedFilteredItems.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        renewSessionWindow(VAULT_PLAYBACK_IDLE_TIMEOUT_MS);
        setViewerState({ items: sortedFilteredItems, initialIndex: index });
      }
    },
    [renewSessionWindow, selectionActive, sortedFilteredItems, toggleSelection]
  );

  const handleLongPressTimelineItem = useCallback(
    (gridItem: { key: string }) => {
      enterSelection(Number(gridItem.key));
    },
    [enterSelection]
  );

  const handleToggleTimelineDay = useCallback(
    (dayItems: { key: string }[]) => {
      toggleManySelection(dayItems.map((entry) => Number(entry.key)));
    },
    [toggleManySelection]
  );

  const handleTimelineScrollActivity = useCallback(() => {
    renewSessionWindow(VAULT_GRANT_TTL_MS);
  }, [renewSessionWindow]);

  const timelineEmptyComponent = useMemo(
    () => (
      <View testID="vault-name-empty" style={{ paddingVertical: 36, alignItems: "center" }}>
        <Text style={{ color: theme.muted, fontSize: 14 }}>
          {debouncedQuery
            ? t("vault.noMatch")
            : inTrash
              ? t("vault.emptyTrash")
              : t("vault.emptyNames")}
        </Text>
      </View>
    ),
    [debouncedQuery, inTrash, t, theme.muted]
  );

  const isUnlocked = session.grant !== null;
  const showGestureOption = session.status === null || session.status.gesture_enabled;
  const hasPassphrase = session.status?.has_passphrase !== false;

  return (
    <SafeAreaView testID="vault-screen" style={{ flex: 1, backgroundColor: theme.background }}>
      <ScreenHeader
        testID="vault-screen-title"
        title={t("vault.title")}
        subtitle={
          session.hostLabel ? `${t("vault.portBadge")} · ${session.hostLabel}` : t("vault.portBadge")
        }
        fallback="/albums"
        closeIcon
        right={
          isUnlocked ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginRight: 4 }}>
              <Pressable
                testID="vault-lock-button"
                accessibilityRole="button"
                accessibilityLabel={t("vault.lock")}
                onPress={handleLockManual}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: theme.card,
                }}
              >
                <Icon name="lock" size={16} color={theme.text} />
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>
                  {t("vault.lock")}
                </Text>
              </Pressable>
            </View>
          ) : null
        }
      />

      {!isUnlocked ? (
        <VaultLockView
          status={session.status}
          statusLoading={session.statusLoading}
          hasPassphrase={hasPassphrase}
          showGestureOption={showGestureOption}
          unlockMode={session.unlockMode}
          passphrase={session.passphrase}
          unlocking={session.unlocking}
          noticeMessage={session.noticeMessage}
          errorMessage={session.errorMessage}
          onChangeUnlockMode={handleChangeUnlockMode}
          onChangePassphrase={session.setPassphrase}
          onSubmitPassphrase={session.handlePassphraseSubmit}
          onCompleteGesture={session.handleGestureComplete}
          onGestureTooShort={handleGestureTooShort}
          onOpenInBrowser={session.openInBrowser}
          onRetryStatus={() => void session.loadStatus()}
        />
      ) : (
        <MediaSourceProvider value={session.mediaSource}>
          <View style={{ flex: 1 }}>
            <VaultBrowserHeader
              scope={browser.scope}
              albums={browser.albums}
              mediaFilter={browser.mediaFilter}
              browseMode={browser.browseMode}
              inTrash={browser.inTrash}
              useItemSource={browser.useItemSource}
              noticeMessage={session.noticeMessage}
              errorMessage={session.errorMessage}
              canRetryLoad={session.canRetryLoad}
              searchInput={browser.searchInput}
              displayCount={browser.displayCount}
              onSelectScope={browser.setScope}
              onSelectMediaFilter={browser.setMediaFilter}
              onSelectBrowseMode={browser.setBrowseMode}
              onOpenReels={handleOpenReels}
              onRetryLoad={browser.triggerRetryLoad}
              onChangeSearchInput={browser.setSearchInput}
            />

            {browser.listLoading && browser.displayCount === 0 ? (
              <View style={{ paddingTop: 36, alignItems: "center", gap: 10 }}>
                <ActivityIndicator color={theme.brand} />
                <Text style={{ color: theme.muted, fontSize: 13 }}>
                  {browser.useItemSource ? t("vault.loadingItems") : t("vault.loadingNames")}
                </Text>
              </View>
            ) : browser.useItemSource ? (
              <View style={{ flex: 1 }}>
                <TimelineList
                  testID="vault-timeline-list"
                  items={browser.timelineItems}
                  serverAddress={session.doorOrigin ?? session.serverUrl}
                  accessToken={null}
                  headers={session.mediaSource.headers}
                  cachePolicy={session.mediaSource.cachePolicy}
                  disableLocalDb={true}
                  selectionActive={selectionActive}
                  isSelected={isSelected}
                  onPressItem={handlePressTimelineItem}
                  onLongPressItem={handleLongPressTimelineItem}
                  onToggleDay={handleToggleTimelineDay}
                  onScrollActivity={handleTimelineScrollActivity}
                  onEndReached={browser.handleTimelineEndReached}
                  ListEmptyComponent={timelineEmptyComponent}
                />
              </View>
            ) : (
              <VaultNameList
                names={browser.filteredNames}
                debouncedQuery={browser.debouncedQuery}
                pullingId={browser.pullingId}
                onPullItem={browser.handlePullItem}
              />
            )}

            {selectionActive && !viewerOpen && !reelsOpen ? (
              <SelectionActionBar
                count={selectionCount}
                isOnline={true}
                onCancel={clearSelection}
                onSelectAll={() => selectAllSelection(browser.sortedFilteredItems.map((i) => i.id))}
                actions={actions.selectionActions}
              />
            ) : null}
          </View>
        </MediaSourceProvider>
      )}

      <VaultOverlays
        grant={session.grant}
        reelsOpen={reelsOpen}
        viewerState={viewerState}
        inTrash={browser.inTrash}
        mediaSource={session.mediaSource}
        actionBusy={actions.actionBusy}
        fetchVaultReelsBatch={actions.fetchVaultReelsBatch}
        resolveReelsVideoUri={actions.resolveReelsVideoUri}
        resolveReelsPosterUri={actions.resolveReelsPosterUri}
        onCloseReels={actions.handleCloseReels}
        onCloseViewer={closeViewer}
        onLock={handleLockManual}
        onPlaybackActivity={handlePlaybackActivity}
        onTrashItems={actions.runTrashItems}
        onConfirmMoveOut={actions.confirmMoveOut}
        onConfirmPurge={actions.confirmPurge}
      />
    </SafeAreaView>
  );
}
