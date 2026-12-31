import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, type ThemeColors } from "@/theme";
import { isGridActionAvailable, type GridAction } from "@/features/mutations/offline";
import { Icon, type IconName } from "./Icon";
import { useHideTabBar } from "./tabBarVisibility";
import { OptionSheet, type SheetOption } from "./OptionSheet";

/**
 * Bottom action bar shown while a grid is in multi-select mode (doc 05). The
 * everyday actions (favorite, add to album, share, trash) sit in the bar; the
 * rest (hide, archive, rating, set as cover, download, delete permanently) are
 * one tap away behind "More", in a sheet, so the bar stays one row on a phone.
 *
 * Offline actions (everything the outbox carries) are always enabled; online-
 * only actions (download/share/delete-permanent) render disabled with a clear
 * "needs a connection" affordance when offline. An action whose handler is left
 * out is not offered at all (nothing to save to the phone, delete-permanent
 * outside the Trash, set-cover outside an album), so the bar never shows a dead
 * button. Purely presentational — it dispatches to injected handlers, so it
 * renders in isolation under test.
 */
/** A screen's own action in the "More" sheet (a person page's "Remove from person"). */
export type SelectionExtraAction = {
  key: string;
  label: string;
  icon?: IconName;
  destructive?: boolean;
  /** Talks to the server directly: disabled, with the reason, while offline. */
  onlineOnly?: boolean;
  onPress: () => void;
};

/** Config-driven action item for reusable selection bars (main 8000 & vault 8001). */
export type SelectionBarAction = {
  key: string;
  testID?: string;
  label: string;
  icon?: IconName;
  placement?: "bar" | "more";
  destructive?: boolean;
  disabled?: boolean;
  onlineOnly?: boolean;
  onPress: () => void;
};

/** Capability switches so callers can selectively disable unsupported actions. */
export type SelectionCapabilities = {
  favorite?: boolean;
  hide?: boolean;
  trash?: boolean;
  addToAlbum?: boolean;
  removeFromAlbum?: boolean;
  share?: boolean;
  download?: boolean;
  deletePermanent?: boolean;
  archive?: boolean;
  rate?: boolean;
  setCover?: boolean;
  moveToVault?: boolean;
};

export type SelectionActionBarProps = {
  count: number;
  isOnline: boolean;
  onFavorite?: () => void;
  onHide?: () => void;
  onTrash?: () => void;
  onAddToAlbum?: () => void;
  /** Only present in an album-detail context (remove selected from THIS album). */
  onRemoveFromAlbum?: () => void;
  /** Save the selection to the phone's gallery; left out when none of it is a server-only photo. */
  onDownload?: () => void;
  onShareLink?: () => void;
  /** Move selected items into the isolated port 8001 private space. */
  onMoveToVault?: () => void;
  /** Delete for good (asks first); only the Trash grid passes it. */
  onDeletePermanent?: () => void;
  /** Archive (or, on the Archive grid, unarchive) the selection. */
  onArchive?: () => void;
  /** Give every selected photo this many stars (0 clears). */
  onRate?: (rating: number) => void;
  /** Make the one selected photo the album's cover; album grids only. */
  onSetCover?: () => void;
  /** Optional explicit config-driven actions (overrides built-in bar/more items when provided). */
  actions?: SelectionBarAction[];
  /** Optional capability flags hiding disabled built-in actions. */
  capabilities?: SelectionCapabilities;
  /** Screen-specific actions, appended to the "More" sheet. */
  extraActions?: SelectionExtraAction[];
  onCancel: () => void;
  onSelectAll?: () => void;
  /**
   * Which way each flag button goes: on Favorites the button unfavorites, on
   * Hidden it unhides, in Trash it restores, in Archive it unarchives. Defaults
   * to setting the flag.
   */
  directions?: { favorite: boolean; hidden: boolean; deleted: boolean; archived?: boolean };
};

const STARS = [1, 2, 3, 4, 5] as const;

export function SelectionActionBar(props: SelectionActionBarProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [moreOpen, setMoreOpen] = useState(false);
  const insets = useSafeAreaInsets();
  useHideTabBar();
  const disabled = props.count === 0;
  const dir = props.directions ?? { favorite: true, hidden: true, deleted: true };
  const archiveDirection = dir.archived ?? true;
  const caps = props.capabilities ?? {};
  const allow = (key: keyof SelectionCapabilities) => caps[key] !== false;

  /** Close the sheet first, then act (the action usually ends selection mode). */
  const fromSheet = (run: () => void) => () => {
    setMoreOpen(false);
    run();
  };
  const onlineOnly = (action: GridAction) => {
    const available = isGridActionAvailable(action, props.isOnline);
    return { disabled: disabled || !available, hint: available ? undefined : t("offline.needsConnection") };
  };

  const explicitBarActions = props.actions?.filter((a) => (a.placement ?? "bar") === "bar") ?? null;
  const explicitMoreActions = props.actions?.filter((a) => a.placement === "more") ?? null;

  const more: SheetOption[] = [];
  if (explicitMoreActions !== null) {
    for (const action of explicitMoreActions) {
      const available = !action.onlineOnly || props.isOnline;
      more.push({
        key: action.key,
        testID: action.testID ?? `action-${action.key}`,
        icon: action.icon,
        label: action.label,
        destructive: action.destructive,
        onPress: fromSheet(action.onPress),
        disabled: disabled || !!action.disabled || !available,
        hint: available ? undefined : t("offline.needsConnection"),
      });
    }
  } else {
    if (props.onHide && allow("hide")) {
      more.push({
        key: "hide",
        testID: "action-hide",
        icon: dir.hidden ? "hide" : "unhide",
        label: dir.hidden ? t("selection.hide") : t("selection.unhide"),
        onPress: fromSheet(props.onHide),
        disabled,
      });
    }
    if (props.onArchive && allow("archive")) {
      more.push({
        key: "archive",
        testID: "action-archive",
        icon: "archive",
        label: archiveDirection ? t("selection.archive") : t("selection.unarchive"),
        onPress: fromSheet(props.onArchive),
        disabled,
      });
    }
    if (props.onMoveToVault && allow("moveToVault")) {
      const available = props.isOnline;
      more.push({
        key: "move-to-vault",
        testID: "action-move-to-vault",
        icon: "lock",
        label: t("selection.moveToVault"),
        onPress: fromSheet(props.onMoveToVault),
        disabled: disabled || !available,
        hint: available ? undefined : t("offline.needsConnection"),
      });
    }
    if (props.onSetCover && allow("setCover") && props.count === 1) {
      more.push({
        key: "set-cover",
        testID: "action-set-cover",
        icon: "photo",
        label: t("selection.setCover"),
        onPress: fromSheet(props.onSetCover),
      });
    }
    if (props.onDownload && allow("download")) {
      more.push({
        key: "download",
        testID: "action-download",
        icon: "download",
        label: t("selection.download"),
        onPress: fromSheet(props.onDownload),
        ...onlineOnly("download"),
      });
    }
    if (props.onDeletePermanent && allow("deletePermanent")) {
      more.push({
        key: "delete-permanent",
        testID: "action-delete-permanent",
        icon: "deleteForever",
        label: t("selection.deletePermanent"),
        onPress: fromSheet(props.onDeletePermanent),
        destructive: true,
        ...onlineOnly("deletePermanent"),
      });
    }
  }

  for (const extra of props.extraActions ?? []) {
    const available = !extra.onlineOnly || props.isOnline;
    more.push({
      key: extra.key,
      testID: `action-${extra.key}`,
      icon: extra.icon,
      label: extra.label,
      destructive: extra.destructive,
      onPress: fromSheet(extra.onPress),
      disabled: disabled || !available,
      hint: available ? undefined : t("offline.needsConnection"),
    });
  }

  const onRate = allow("rate") ? props.onRate : undefined;

  return (
    <>
      <View
        testID="selection-top-bar"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          paddingTop: insets.top,
          backgroundColor: theme.background,
          borderBottomColor: theme.border,
          borderBottomWidth: 1,
        }}
      >
        <View style={{ height: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 4, gap: 4 }}>
          <Pressable
            testID="selection-cancel"
            accessibilityRole="button"
            accessibilityLabel={t("selection.cancel")}
            onPress={props.onCancel}
            hitSlop={6}
            style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="close" size={24} color={theme.text} />
          </Pressable>
          <Text testID="selection-count" style={{ flex: 1, color: theme.text, fontWeight: "600", fontSize: 18 }}>
            {t("selection.selectedCount", { count: props.count })}
          </Text>
          {props.onSelectAll ? (
            <Pressable
              testID="selection-select-all"
              accessibilityRole="button"
              onPress={props.onSelectAll}
              hitSlop={8}
              style={{ paddingHorizontal: 12, paddingVertical: 8 }}
            >
              <Text style={{ color: theme.brand, fontWeight: "600", fontSize: 15 }}>{t("selection.selectAll")}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    <View
      testID="selection-action-bar"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: theme.background,
        borderTopColor: theme.border,
        borderTopWidth: 1,
        paddingHorizontal: 4,
        paddingTop: 6,
        paddingBottom: 8 + insets.bottom,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
        {explicitBarActions !== null ? (
          <>
            {explicitBarActions.map((action) => {
              const available = !action.onlineOnly || props.isOnline;
              return (
                <BarButton
                  key={action.key}
                  testID={action.testID ?? `action-${action.key}`}
                  icon={action.icon ?? "more"}
                  label={action.label}
                  onPress={action.onPress}
                  disabled={disabled || !!action.disabled || !available}
                  theme={theme}
                />
              );
            })}
            {more.length > 0 || onRate ? (
              <BarButton
                testID="action-more"
                icon="more"
                label={t("selection.more")}
                onPress={() => setMoreOpen(true)}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
          </>
        ) : (
          <>
            {props.onShareLink && allow("share") ? (
              <BarButton
                testID="action-share-link"
                icon="share"
                label={t("selection.share")}
                onPress={props.onShareLink}
                disabled={onlineOnly("shareLink").disabled}
                theme={theme}
              />
            ) : null}
            {props.onFavorite && allow("favorite") ? (
              <BarButton
                testID="action-favorite"
                icon={dir.favorite ? "starOutline" : "star"}
                label={dir.favorite ? t("selection.favorite") : t("selection.unfavorite")}
                onPress={props.onFavorite}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
            {props.onAddToAlbum && allow("addToAlbum") ? (
              <BarButton
                testID="action-add-album"
                icon="add"
                label={t("selection.add")}
                onPress={props.onAddToAlbum}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
            {props.onTrash && allow("trash") ? (
              <BarButton
                testID="action-trash"
                icon={dir.deleted ? "trash" : "restore"}
                label={dir.deleted ? t("selection.trash") : t("selection.restore")}
                onPress={props.onTrash}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
            {props.onRemoveFromAlbum && allow("removeFromAlbum") ? (
              <BarButton
                testID="action-remove-album"
                icon="close"
                label={t("mutations.remove")}
                onPress={props.onRemoveFromAlbum}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
            {more.length > 0 || onRate ? (
              <BarButton
                testID="action-more"
                icon="more"
                label={t("selection.more")}
                onPress={() => setMoreOpen(true)}
                disabled={disabled}
                theme={theme}
              />
            ) : null}
          </>
        )}
      </View>

      <OptionSheet
        visible={moreOpen}
        title={t("selection.moreTitle")}
        options={more}
        onClose={() => setMoreOpen(false)}
        testID="selection-more-sheet"
      >
        {onRate ? (
          <View style={{ paddingVertical: 10, borderBottomColor: theme.border, borderBottomWidth: 1, gap: 8 }}>
            <Text style={{ color: theme.text, fontSize: 15 }}>{t("selection.rating")}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {STARS.map((stars) => (
                <Pressable
                  key={stars}
                  testID={`action-rate-${stars}`}
                  accessibilityRole="button"
                  accessibilityLabel={t("selection.ratingStars", { count: stars })}
                  onPress={fromSheet(() => onRate(stars))}
                  hitSlop={6}
                  style={{ padding: 4 }}
                >
                  <Icon name="starOutline" size={26} color={theme.brand} />
                </Pressable>
              ))}
              <Pressable
                testID="action-rate-0"
                accessibilityRole="button"
                onPress={fromSheet(() => onRate(0))}
                hitSlop={6}
                style={{ marginLeft: "auto", padding: 4 }}
              >
                <Text style={{ color: theme.brand, fontWeight: "600" }}>{t("selection.clearRating")}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </OptionSheet>
    </View>
    </>
  );
}

function BarButton({
  icon,
  label,
  onPress,
  disabled,
  theme,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  theme: ThemeColors;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={{ flex: 1, maxWidth: 88, minHeight: 52, alignItems: "center", justifyContent: "center", gap: 2, opacity: disabled ? 0.4 : 1 }}
    >
      <Icon name={icon} size={22} color={theme.text} />
      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 11, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}
