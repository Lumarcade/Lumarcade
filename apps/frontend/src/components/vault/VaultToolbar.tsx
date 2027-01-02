import type { VaultAlbum, VaultMediaFilter, VaultSortField, VaultSortOrder } from "@librephotos/api-client";
import { ActionIcon, Button, Group, Menu, SegmentedControl, Select, Stack, Text, Tooltip } from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import {
  IconCopy as Copy,
  IconFileText as FileText,
  IconKey as Key,
  IconPlayerPlayFilled as Play,
  IconPlus as Plus,
  IconArrowsShuffle as Shuffle,
  IconSortAscending as SortAsc,
  IconSortDescending as SortDesc,
  IconSparkles as Sparkles,
  IconSwipe as Swipe,
  IconTools as Tools,
  IconTrash as Trash,
  IconUpload as Upload,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { SHEET_QUERY } from "../../theme/menuTheme";
import { BottomSheet } from "../common/BottomSheet";
import { ConfirmPopover } from "../sharing/ConfirmPopover";
import classes from "./VaultBrowser.module.css";

export type VaultView = "all" | "trash" | number;
export type VaultBrowseMode = "names" | "grid";
export type VaultGridDensity = "compact" | "normal" | "large";
export type VaultToolKind = "duplicates" | "swipe" | "ocr" | "review";

type Props = Readonly<{
  view: VaultView;
  browseMode: VaultBrowseMode;
  mediaFilter?: VaultMediaFilter;
  sortBy?: VaultSortField;
  sortOrder?: VaultSortOrder;
  density?: VaultGridDensity;
  albums: VaultAlbum[];
  totalCount: number;
  trashCount?: number | null;
  selectedAlbumTitle: string;
  inTrash: boolean;
  roaming: boolean;
  canPlay: boolean;
  deletingAlbum: boolean;
  onView: (view: VaultView) => void;
  onBrowseMode: (mode: VaultBrowseMode) => void;
  onMediaFilter?: (filter: VaultMediaFilter) => void;
  onSortBy?: (sort: VaultSortField) => void;
  onToggleSortOrder?: () => void;
  onDensity?: (density: VaultGridDensity) => void;
  onOpenTool?: (tool: VaultToolKind) => void;
  onNewAlbum: () => void;
  onUpload: () => void;
  onToggleRoam: () => void;
  onPlay: () => void;
  onDeleteAlbum: () => void;
  onChangePassphrase: () => void;
}>;

function VaultFilterBar({
  mediaFilter,
  sortBy,
  sortOrder,
  density,
  onMediaFilter,
  onSortBy,
  onToggleSortOrder,
  onDensity,
}: Readonly<{
  mediaFilter: VaultMediaFilter;
  sortBy: VaultSortField;
  sortOrder: VaultSortOrder;
  density: VaultGridDensity;
  onMediaFilter?: (filter: VaultMediaFilter) => void;
  onSortBy?: (sort: VaultSortField) => void;
  onToggleSortOrder?: () => void;
  onDensity?: (density: VaultGridDensity) => void;
}>) {
  const { t } = useTranslation();
  return (
    <Group gap="xs" wrap="wrap">
      {onMediaFilter ? (
        <SegmentedControl
          size="xs"
          value={mediaFilter}
          onChange={v => onMediaFilter(v as VaultMediaFilter)}
          data={[
            { value: "all", label: t("vault.filterAll") },
            { value: "photo", label: t("vault.filterPhotos") },
            { value: "video", label: t("vault.filterVideos") },
          ]}
        />
      ) : null}
      {onSortBy ? (
        <Select
          size="xs"
          w={110}
          aria-label={t("vault.sortNewest")}
          value={sortBy}
          allowDeselect={false}
          onChange={v => {
            if (v) onSortBy(v as VaultSortField);
          }}
          data={[
            { value: "created_at", label: t("vault.sortNewest") },
            { value: "size", label: t("vault.sortSize") },
            { value: "duration", label: t("vault.sortDuration") },
          ]}
        />
      ) : null}
      {onToggleSortOrder ? (
        <Tooltip label={sortOrder === "asc" ? t("vault.sortAsc") : t("vault.sortDesc")}>
          <ActionIcon
            variant="default"
            size="md"
            aria-label={sortOrder === "asc" ? t("vault.sortAsc") : t("vault.sortDesc")}
            onClick={onToggleSortOrder}
          >
            {sortOrder === "asc" ? <SortAsc size={16} /> : <SortDesc size={16} />}
          </ActionIcon>
        </Tooltip>
      ) : null}
      {onDensity ? (
        <SegmentedControl
          size="xs"
          value={density}
          onChange={v => onDensity(v as VaultGridDensity)}
          data={[
            { value: "compact", label: t("vault.densityCompact") },
            { value: "normal", label: t("vault.densityNormal") },
            { value: "large", label: t("vault.densityLarge") },
          ]}
        />
      ) : null}
    </Group>
  );
}

/** The private space's album chips, filter/sort/density bar, private tool menu, and roam/play actions. */
export function VaultToolbar(props: Props) {
  const {
    view,
    browseMode,
    mediaFilter = "all",
    sortBy = "created_at",
    sortOrder = "desc",
    density = "normal",
    albums,
    totalCount,
    trashCount,
    selectedAlbumTitle,
    inTrash,
    roaming,
    canPlay,
    deletingAlbum,
    onView,
    onBrowseMode,
    onMediaFilter,
    onSortBy,
    onToggleSortOrder,
    onDensity,
    onOpenTool,
    onNewAlbum,
    onUpload,
    onToggleRoam,
    onPlay,
    onDeleteAlbum,
    onChangePassphrase,
  } = props;
  const { t } = useTranslation();
  const selectedAlbumId = typeof view === "number" ? view : null;
  const phone = useMediaQuery(SHEET_QUERY);
  const [opened, { open, close }] = useDisclosure(false);
  const finish = (action: () => void) => () => {
    close();
    action();
  };

  const albumButtons = (
    <div className={classes.albums}>
      <Button variant={view === "all" ? "filled" : "light"} size="compact-sm" onClick={finish(() => onView("all"))}>
        {t("vault.all")} ({totalCount})
      </Button>
      {albums.map(album => (
        <Button
          key={album.id}
          variant={view === album.id ? "filled" : "light"}
          size="compact-sm"
          onClick={finish(() => onView(album.id))}
        >
          {album.title} ({album.item_count})
        </Button>
      ))}
      <Tooltip label={t("vault.newAlbum")}>
        <ActionIcon variant="light" size="md" aria-label={t("vault.newAlbum")} onClick={finish(onNewAlbum)}>
          <Plus size={16} />
        </ActionIcon>
      </Tooltip>
      <Button
        variant={inTrash ? "filled" : "subtle"}
        color={inTrash ? "red" : "gray"}
        size="compact-sm"
        leftSection={<Trash size={14} />}
        onClick={finish(() => onView("trash"))}
      >
        {trashCount !== null && trashCount !== undefined ? `${t("vault.trash")} (${trashCount})` : t("vault.trash")}
      </Button>
    </div>
  );

  const filterBar =
    !inTrash && !roaming && browseMode === "grid" ? (
      <VaultFilterBar
        mediaFilter={mediaFilter}
        sortBy={sortBy}
        sortOrder={sortOrder}
        density={density}
        onMediaFilter={onMediaFilter}
        onSortBy={onSortBy}
        onToggleSortOrder={onToggleSortOrder}
        onDensity={onDensity}
      />
    ) : null;

  const toolItems: { kind: VaultToolKind; label: string; icon: React.ReactNode }[] = [
    { kind: "duplicates", label: t("vault.duplicatesTitle"), icon: <Copy size={15} /> },
    { kind: "swipe", label: t("vault.swipeTitle"), icon: <Swipe size={15} /> },
    { kind: "ocr", label: t("vault.ocrTitle"), icon: <FileText size={15} /> },
    { kind: "review", label: t("vault.reviewTitle"), icon: <Sparkles size={15} /> },
  ];

  const actions = (
    <Group gap="xs" wrap={phone ? "wrap" : "nowrap"}>
      {!inTrash && !roaming ? (
        <SegmentedControl
          size="xs"
          value={browseMode}
          onChange={value => onBrowseMode(value === "grid" ? "grid" : "names")}
          data={[
            { value: "names", label: t("vault.pullout.modeNames") },
            { value: "grid", label: t("vault.pullout.modeGrid") },
          ]}
        />
      ) : null}
      {!inTrash && onOpenTool ? (
        phone ? (
          <Group gap="xs" wrap="wrap">
            {toolItems.map(tool => (
              <Button
                key={tool.kind}
                variant="light"
                size="compact-sm"
                leftSection={tool.icon}
                onClick={finish(() => onOpenTool(tool.kind))}
              >
                {tool.label}
              </Button>
            ))}
          </Group>
        ) : (
          <Menu shadow="md" width={210} position="bottom-end">
            <Menu.Target>
              <Button variant="default" size="compact-md" leftSection={<Tools size={15} />}>
                {t("vault.toolsMenu")}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              {toolItems.map(tool => (
                <Menu.Item key={tool.kind} leftSection={tool.icon} onClick={() => onOpenTool(tool.kind)}>
                  {tool.label}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        )
      ) : null}
      {!inTrash ? (
        <Tooltip label={t("vault.roam")}>
          <ActionIcon
            variant={roaming ? "filled" : "default"}
            size="md"
            aria-label={t("vault.roam")}
            aria-pressed={roaming}
            onClick={finish(onToggleRoam)}
          >
            <Shuffle size={16} />
          </ActionIcon>
        </Tooltip>
      ) : null}
      {!inTrash && !roaming && canPlay ? (
        <Tooltip label={t("vault.playAll")}>
          <ActionIcon variant="default" size="md" aria-label={t("vault.playAll")} onClick={finish(onPlay)}>
            <Play size={16} />
          </ActionIcon>
        </Tooltip>
      ) : null}
      {!inTrash ? (
        <Button size="compact-md" leftSection={<Upload size={16} />} onClick={finish(onUpload)}>
          {t("vault.uploadFiles")}
        </Button>
      ) : null}
      {selectedAlbumId !== null ? (
        <ConfirmPopover
          message={t("vault.deleteAlbumBody", { title: selectedAlbumTitle })}
          confirmLabel={t("delete")}
          color="red"
          tooltip={t("vault.deleteAlbum")}
          onConfirm={finish(onDeleteAlbum)}
        >
          <ActionIcon
            variant="default"
            color="red"
            size="md"
            loading={deletingAlbum}
            aria-label={t("vault.deleteAlbum")}
          >
            <Trash size={16} />
          </ActionIcon>
        </ConfirmPopover>
      ) : null}
      <Tooltip label={t("vault.changePassphrase")}>
        <ActionIcon
          variant="default"
          size="md"
          aria-label={t("vault.changePassphrase")}
          onClick={finish(onChangePassphrase)}
        >
          <Key size={16} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );

  return (
    <Stack gap="xs">
      <div className={classes.toolbar}>
        {phone ? (
          <Text truncate>{inTrash ? t("vault.trash") : selectedAlbumTitle || t("vault.all")}</Text>
        ) : (
          albumButtons
        )}
        {phone ? (
          <>
            <Button variant="light" onClick={open}>
              {t("wave.actions")}
            </Button>
            <BottomSheet opened={opened} onClose={close} title={t("wave.actions")}>
              <Stack p="md">
                {albumButtons}
                {filterBar}
                {actions}
              </Stack>
            </BottomSheet>
          </>
        ) : (
          actions
        )}
      </div>
      {!phone ? filterBar : null}
    </Stack>
  );
}
