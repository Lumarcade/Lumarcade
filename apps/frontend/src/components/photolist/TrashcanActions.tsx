import type { TrashSnapshot } from "@librephotos/api-client";
import { ActionIcon, Group } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconArrowBackUp as ArrowBackUp, IconBoxOff as BoxOff, IconTrash as Trash } from "@tabler/icons-react";
import { useLocation } from "@tanstack/react-router";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useMarkPhotosDeletedMutation,
  usePurgeDeletedPhotosMutation,
  useSetOutOfLibraryMutation,
  type TrashNow,
} from "../../api_client/photos/hooks";
import { DisabledReason } from "../common/DisabledReason";
import { ConfirmModal } from "../modals/ConfirmModal";
import { hasSelection, selectedCount, toPhotoSelection } from "./photoListSelection";
import type { Selected } from "./photoListSelection";

type Props = {
  selected: Selected;
  snapshot?: TrashSnapshot | null;
  /** The action is done: select mode ends. */
  onDone: () => void;
};

export function TrashcanActions({ selected, snapshot = null, onDone }: Readonly<Props>) {
  const [deleteDialogOpen, { open: openDeleteDialog, close: closeDeleteDialog }] = useDisclosure(false);
  const { t } = useTranslation();
  const location = useLocation();
  const markPhotosDeleted = useMarkPhotosDeletedMutation();
  const setOutOfLibrary = useSetOutOfLibraryMutation();
  const [trashNow, setTrashNow] = useState<TrashNow | null>(null);
  const purgeDeletedPhotos = usePurgeDeletedPhotosMutation({ onSelectionChanged: setTrashNow });
  const count = selectedCount(selected);
  const confirmCount = trashNow?.count ?? count;
  const bound = trashNow ? trashNow.snapshot : snapshot;

  const handlePermanentDelete = () => {
    purgeDeletedPhotos.mutate(
      {
        selection: toPhotoSelection(selected),
        bound:
          selected.kind === "all"
            ? { expectedCount: confirmCount, trashedBefore: bound?.at, expectedDigest: bound?.digest ?? undefined }
            : undefined,
      },
      {
        onSuccess: () => {
          setTrashNow(null);
          onDone();
          closeDeleteDialog();
        },
      }
    );
  };

  const closePermanentDelete = () => {
    setTrashNow(null);
    closeDeleteDialog();
  };

  const restore = () => {
    markPhotosDeleted.mutate({ ...toPhotoSelection(selected), deleted: false }, { onSuccess: onDone });
  };

  // Out of the library, keeping the file: it leaves the trash on the way out.
  const moveOut = () => {
    setOutOfLibrary.mutate({ ...toPhotoSelection(selected), out: true }, { onSuccess: onDone });
  };

  // Shared by each Tooltip and the aria-label of its icon-only button.
  const restoreLabel = count === 1 ? t("trash.restorePhoto") : t("trash.restorePhotos", { count });
  const noSelection = !hasSelection(selected) && t("selectionactions.selectphotosfirst");
  const deleteLabel = count === 1 ? t("trash.deletePermanently") : t("trash.deletePhotosPermanently", { count });
  const moveOutLabel = t("selectionactions.outoflibrary");

  return (
    <Group>
      {location.pathname.startsWith("/deleted") && (
        <>
          <DisabledReason label={restoreLabel} reason={noSelection} position="bottom">
            <ActionIcon variant="light" aria-label={restoreLabel} onClick={restore}>
              <ArrowBackUp />
            </ActionIcon>
          </DisabledReason>

          <DisabledReason label={moveOutLabel} reason={noSelection} position="bottom">
            <ActionIcon variant="light" aria-label={moveOutLabel} onClick={moveOut}>
              <BoxOff />
            </ActionIcon>
          </DisabledReason>

          <DisabledReason label={deleteLabel} reason={noSelection} position="bottom">
            <ActionIcon
              variant="light"
              color="red"
              aria-label={deleteLabel}
              onClick={() => {
                openDeleteDialog();
              }}
            >
              <Trash />
            </ActionIcon>
          </DisabledReason>
        </>
      )}

      <ConfirmModal
        opened={deleteDialogOpen}
        onClose={closePermanentDelete}
        onConfirm={handlePermanentDelete}
        loading={purgeDeletedPhotos.isPending}
        title={t("trash.deleteConfirmTitle", { count: confirmCount })}
        message={
          trashNow === null ? t("trash.permanentDeleteWarning") : t("trash.selectionChanged", { count: trashNow.count })
        }
        confirmLabel={
          confirmCount === 1
            ? t("trash.deletePermanently")
            : t("trash.deletePhotosPermanently", { count: confirmCount })
        }
        irreversible
      />
    </Group>
  );
}
