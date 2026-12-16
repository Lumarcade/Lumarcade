import { ActionIcon, Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import {
  IconCheck as Check,
  IconX as Close,
  IconLogout as MoveOut,
  IconRestore as Restore,
  IconChecks as SelectAll,
  IconTrash as Trash,
} from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { DIALOG_SIZE } from "../modals/dialogSize";
import { modalTitleStyles } from "../modals/modalTitleStyles";
import { ConfirmPopover } from "../sharing/ConfirmPopover";
import classes from "./VaultBrowser.module.css";
import { VaultChangePassphrase } from "./VaultUnlockPanel";

export function VaultSelectionBar({
  count,
  allSelected,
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
  allSelected: boolean;
  inTrash: boolean;
  busy: boolean;
  onToggleAll: () => void;
  onMoveOut: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onPurge: () => void;
  onClear: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <div className={classes.selectionBar} role="toolbar" aria-label={t("vault.select")}>
      <Group gap={6} wrap="nowrap">
        <Check size={16} />
        <Text size="sm" fw={600}>
          {count}
        </Text>
      </Group>
      <Button variant="subtle" size="compact-sm" leftSection={<SelectAll size={15} />} onClick={onToggleAll}>
        {allSelected ? t("vault.deselect") : t("vault.selectAll")}
      </Button>
      {inTrash ? (
        <>
          <Button
            variant="light"
            size="compact-sm"
            leftSection={<Restore size={15} />}
            loading={busy}
            onClick={onRestore}
          >
            {t("vault.restore")}
          </Button>
          <ConfirmPopover
            message={t("vault.purgeConfirm")}
            confirmLabel={t("vault.purge")}
            color="red"
            tooltip={t("vault.purge")}
            onConfirm={onPurge}
          >
            <Button variant="filled" color="red" size="compact-sm" leftSection={<Trash size={15} />} loading={busy}>
              {t("vault.purge")}
            </Button>
          </ConfirmPopover>
        </>
      ) : (
        <>
          <Button
            variant="light"
            size="compact-sm"
            leftSection={<MoveOut size={15} />}
            loading={busy}
            onClick={onMoveOut}
          >
            {t("vault.moveOut")}
          </Button>
          <Button
            variant="filled"
            color="red"
            size="compact-sm"
            leftSection={<Trash size={15} />}
            loading={busy}
            onClick={onTrash}
          >
            {t("vault.moveToTrash")}
          </Button>
        </>
      )}
      <ActionIcon variant="subtle" size="sm" aria-label={t("cancel")} onClick={onClear}>
        <Close size={16} />
      </ActionIcon>
    </div>
  );
}

export function NewVaultAlbumModal({
  opened,
  onClose,
  title,
  onTitleChange,
  loading,
  onSubmit,
}: Readonly<{
  opened: boolean;
  onClose: () => void;
  title: string;
  onTitleChange: (value: string) => void;
  loading: boolean;
  onSubmit: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size={DIALOG_SIZE.sm}
      title={t("vault.newAlbum")}
      styles={modalTitleStyles}
    >
      <Stack gap="sm">
        <TextInput
          label={t("vault.albumName")}
          value={title}
          onChange={event => onTitleChange(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Enter") onSubmit();
          }}
          data-autofocus
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button loading={loading} disabled={!title.trim()} onClick={onSubmit}>
            {t("vault.createAlbum")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function VaultPassphraseModal({
  opened,
  grant = "",
  onClose,
  onChanged,
}: Readonly<{ opened: boolean; grant?: string; onClose: () => void; onChanged: () => void }>) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size={DIALOG_SIZE.sm}
      title={t("vault.changePassphrase")}
      styles={modalTitleStyles}
    >
      <VaultChangePassphrase grant={grant} onChanged={onChanged} />
    </Modal>
  );
}
