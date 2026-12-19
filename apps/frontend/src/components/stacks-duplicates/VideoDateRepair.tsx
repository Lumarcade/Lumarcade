import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslation } from "react-i18next";
import { useRepairVideoDates, useVideoDatePreview } from "../../api_client/integrity/hooks";

export function VideoDateRepair() {
  const { t } = useTranslation();
  const [opened, { open: openModal, close }] = useDisclosure(false);
  const preview = useVideoDatePreview(opened);
  const repair = useRepairVideoDates();
  const open = () => {
    repair.reset();
    openModal();
    void preview.refetch();
  };
  return (
    <>
      <Button variant="light" onClick={open}>
        {t("windowsLibrary.videoRepair")}
      </Button>
      <Modal opened={opened} onClose={close} title={t("windowsLibrary.videoRepair")}>
        <Stack>
          <Text>{t("windowsLibrary.videoExplanation")}</Text>
          {preview.data && (
            <Text>
              {t("windowsLibrary.videoPreview", { available: preview.data.available, skipped: preview.data.skipped })}
            </Text>
          )}
          {repair.data && (
            <Alert color="green">
              {t("windowsLibrary.videoResult", { updated: repair.data.updated, skipped: repair.data.skipped })}
            </Alert>
          )}
          {(preview.isError || repair.isError) && <Alert color="red">{t("windowsLibrary.error")}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t("windowsLibrary.close")}
            </Button>
            <Button
              disabled={!preview.data?.available || !!repair.data}
              loading={repair.isPending || preview.isFetching}
              onClick={() => repair.mutate()}
            >
              {t("windowsLibrary.confirm")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
