import type { VaultAlbum } from "@librephotos/api-client";
import { ActionIcon, Button, Group, SegmentedControl, Stack, Text, Tooltip } from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import {
  IconKey as Key,
  IconPlayerPlayFilled as Play,
  IconPlus as Plus,
  IconArrowsShuffle as Shuffle,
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

type Props = Readonly<{
  view: VaultView;
  browseMode: VaultBrowseMode;
  albums: VaultAlbum[];
  totalCount: number;
  trashCount: number;
  selectedAlbumTitle: string;
  inTrash: boolean;
  roaming: boolean;
  canPlay: boolean;
  deletingAlbum: boolean;
  onView: (view: VaultView) => void;
  onBrowseMode: (mode: VaultBrowseMode) => void;
  onNewAlbum: () => void;
  onUpload: () => void;
  onToggleRoam: () => void;
  onPlay: () => void;
  onDeleteAlbum: () => void;
  onChangePassphrase: () => void;
}>;

/** The private space's album chips, its upload and album actions, and the roam and play entries. */
export function VaultToolbar({
  view,
  browseMode,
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
  onNewAlbum,
  onUpload,
  onToggleRoam,
  onPlay,
  onDeleteAlbum,
  onChangePassphrase,
}: Props) {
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
        {t("vault.trash")} ({trashCount})
      </Button>
    </div>
  );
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
    <div className={classes.toolbar}>
      {phone ? <Text truncate>{inTrash ? t("vault.trash") : selectedAlbumTitle || t("vault.all")}</Text> : albumButtons}

      {phone ? (
        <>
          <Button variant="light" onClick={open}>
            {t("wave.actions")}
          </Button>
          <BottomSheet opened={opened} onClose={close} title={t("wave.actions")}>
            <Stack p="md">
              {albumButtons}
              {actions}
            </Stack>
          </BottomSheet>
        </>
      ) : (
        actions
      )}
    </div>
  );
}
