import { Button, FileButton, Group, Modal, Progress, Select, Stack, Text, TextInput } from "@mantine/core";
import { IconUpload as Upload } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLibraryFoldersQuery } from "../../api_client/user/hooks/useLibraryFolders";
import { useUploadVaultItemsMutation, type VaultUploadProgress } from "../../api_client/vault/hooks";
import { DIALOG_SIZE } from "../modals/dialogSize";
import { modalTitleStyles } from "../modals/modalTitleStyles";

const DEFAULT_VAULT_OPTION = "__vault_default__";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  albumId: number | null;
  grant: string;
  onUploaded: (count: number) => void;
}>;

function joinFolder(base: string, sub: string): string {
  const cleanSub = sub.trim().replace(/^[/\\]+|[/\\]+$/g, "");
  if (!cleanSub) return base;
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[/\\]+$/, "")}${sep}${cleanSub}`;
}

/**
 * Upload photos/videos directly into the private space, letting the user choose a library folder
 * so uploaded files share the same native experience as library-imported items, with live progress.
 */
export function VaultUploadModal({ opened, onClose, albumId, grant, onUploaded }: Props) {
  const { t } = useTranslation();
  const foldersQuery = useLibraryFoldersQuery("self", opened);
  const upload = useUploadVaultItemsMutation(albumId, grant, { reportsErrors: true });
  const [selectedFolder, setSelectedFolder] = useState<string>(DEFAULT_VAULT_OPTION);
  const [subfolder, setSubfolder] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<VaultUploadProgress | null>(null);

  const availableFolders = useMemo(
    () => (foldersQuery.data?.folders ?? []).filter(folder => folder.available),
    [foldersQuery.data]
  );

  // Default to the first available library folder when opened.
  useEffect(() => {
    if (opened && selectedFolder === DEFAULT_VAULT_OPTION && availableFolders.length > 0) {
      const first = availableFolders[0];
      if (first) setSelectedFolder(first.path);
    }
  }, [opened, selectedFolder, availableFolders]);

  const folderOptions = useMemo(
    () => [
      ...availableFolders.map(folder => ({ value: folder.path, label: folder.path })),
      { value: DEFAULT_VAULT_OPTION, label: t("vault.uploadFolderDefault") },
    ],
    [availableFolders, t]
  );

  const busy = upload.isPending;

  const close = () => {
    if (busy) return;
    setFiles([]);
    setProgress(null);
    onClose();
  };

  const startUpload = async () => {
    if (files.length === 0) return;
    const targetFolder = selectedFolder === DEFAULT_VAULT_OPTION ? undefined : joinFolder(selectedFolder, subfolder);
    try {
      const uploadedCount = await upload.mutateAsync({
        files,
        targetFolder,
        onProgress: setProgress,
      });
      setFiles([]);
      setProgress(null);
      onUploaded(uploadedCount);
      onClose();
    } catch {
      setProgress(null);
    }
  };

  const pct = progress && progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <Modal
      opened={opened}
      onClose={close}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      size={DIALOG_SIZE.sm}
      title={t("vault.uploadTitle")}
      styles={modalTitleStyles}
    >
      <Stack gap="sm">
        <Select
          label={t("vault.uploadFolder")}
          data={folderOptions}
          value={selectedFolder}
          onChange={val => setSelectedFolder(val ?? DEFAULT_VAULT_OPTION)}
          disabled={busy}
        />
        {selectedFolder !== DEFAULT_VAULT_OPTION ? (
          <TextInput
            label={t("vault.uploadSubfolder")}
            placeholder={t("vault.uploadSubfolderPlaceholder")}
            value={subfolder}
            onChange={event => setSubfolder(event.currentTarget.value)}
            disabled={busy}
          />
        ) : null}
        <Text size="xs" c="dimmed">
          {t("vault.uploadFolderHint")}
        </Text>

        <Group gap="xs" align="center">
          <FileButton
            onChange={picked => setFiles((picked ?? []).filter(file => file !== null))}
            accept="image/*,video/*"
            multiple
            disabled={busy}
          >
            {props => (
              <Button {...props} variant="light" leftSection={<Upload size={16} />} disabled={busy}>
                {t("vault.uploadPickFiles")}
              </Button>
            )}
          </FileButton>
          {files.length > 0 ? (
            <Text size="sm" c="dimmed">
              {t("vault.uploadSelectedCount", { count: files.length })}
            </Text>
          ) : null}
        </Group>

        {progress ? (
          <Stack gap={4}>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {t("vault.uploadProgress", {
                completed: progress.completed,
                total: progress.total,
                name: progress.fileName,
              })}
            </Text>
            <Progress value={pct} animated />
          </Stack>
        ) : null}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={close} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void startUpload()} loading={busy} disabled={files.length === 0}>
            {t("vault.uploadFiles")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
