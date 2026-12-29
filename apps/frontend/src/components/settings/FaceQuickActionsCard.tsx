import { Alert, Badge, Button, Group, Modal, Stack, Text, Title } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconAdjustments, IconFaceId, IconRefresh, IconSparkles, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useTrainFacesMutation } from "../../api_client/faces";
import { useGetSettingsQuery, useRebuildFacesMutation } from "../../api_client/settings/hooks";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { useJobQueue } from "../../hooks/useJobQueue";
import { notification } from "../../service/notifications";
import { Panel } from "../common/surfaces/Panel";
import { SETTINGS_SECTIONS } from "./sectionIds";
import { SettingsCard } from "./SettingsCard";
import { useSettingsMode } from "./useSettingsMode";

type Props = Readonly<{
  isAdmin: boolean;
  onOpenSection?: (section: "general" | "access" | "private-space" | "library" | "tasks" | "system") => void;
}>;

export function FaceQuickActionsCard({ isAdmin, onOpenSection }: Props) {
  const { t } = useTranslation();
  const { data: siteSettings } = useGetSettingsQuery();
  const { data: userSelfDetails } = useCurrentUserSelfDetailsQuery();
  const trainFaces = useTrainFacesMutation();
  const rebuildFaces = useRebuildFacesMutation();
  const queue = useJobQueue();
  const { setMode } = useSettingsMode();
  const [rebuildOpened, { open: openRebuild, close: closeRebuild }] = useDisclosure(false);

  const modelName = siteSettings?.face_recognition_model ?? "antelopev2";
  const minSamples = userSelfDetails?.min_samples ?? 2;
  const epsilon = Number(userSelfDetails?.cluster_selection_epsilon ?? 0);

  const handleOpenClusterParams = () => {
    setMode("full");
    onOpenSection?.("general");
    if (typeof window !== "undefined") {
      window.location.hash = `#${SETTINGS_SECTIONS.faces}`;
    }
  };

  const handleOpenModelSettings = () => {
    setMode("full");
    onOpenSection?.("system");
  };

  const handleRebuildFaces = async () => {
    try {
      await rebuildFaces.mutateAsync();
      closeRebuild();
      notification.success(t("sitesettings.face_rebuild_started"));
    } catch {
      notification.error(t("sitesettings.face_rebuild_failed"));
    }
  };

  return (
    <>
      <Modal
        opened={rebuildOpened}
        onClose={closeRebuild}
        title={t("sitesettings.face_rebuild_confirm_title")}
        centered
      >
        <Stack>
          <Text size="sm">{t("sitesettings.face_rebuild_confirm_body")}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={closeRebuild} disabled={rebuildFaces.isPending}>
              {t("cancel")}
            </Button>
            <Button color="red" onClick={() => void handleRebuildFaces()} loading={rebuildFaces.isPending}>
              {t("sitesettings.face_rebuild_confirm_action")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <SettingsCard data-testid="face-quick-actions-card">
        <Stack gap="sm">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Group gap="xs">
              <IconFaceId size={20} />
              <Title order={4}>{t("faceQuickActions.title")}</Title>
            </Group>
            <Badge variant="light" color="brand" size="sm" data-testid="face-quick-model-badge">
              {t("faceQuickActions.modelBadge", { model: modelName })}
            </Badge>
          </Group>

          <Text size="sm" c="dimmed">
            {t("faceQuickActions.desc")}
          </Text>

          <Panel p="sm">
            <Stack gap="xs">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Text size="sm" fw={500}>
                  {t("faceQuickActions.clusteringSummaryTitle")}
                </Text>
                <Group gap="xs">
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    leftSection={<IconAdjustments size={14} />}
                    onClick={handleOpenClusterParams}
                    data-testid="face-quick-params-btn"
                  >
                    {t("faceQuickActions.openParams")}
                  </Button>
                  {isAdmin && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      leftSection={<IconSparkles size={14} />}
                      onClick={handleOpenModelSettings}
                      data-testid="face-quick-model-btn"
                    >
                      {t("faceQuickActions.switchModel")}
                    </Button>
                  )}
                </Group>
              </Group>
              <Text size="xs" c="dimmed">
                {t("faceQuickActions.clusteringSummary", {
                  strictness: minSamples,
                  epsilon: epsilon === 0 ? t("settings.size.off") : String(epsilon),
                })}
              </Text>
            </Stack>
          </Panel>

          {queue.busy && (
            <Alert color="brand" variant="light" py="xs">
              <Text size="xs">{t("jobs.queuebusy.reason")}</Text>
            </Alert>
          )}

          <Group gap="sm" wrap="wrap">
            <Button
              variant="light"
              leftSection={<IconRefresh size={16} />}
              loading={trainFaces.isPending}
              disabled={queue.busy}
              onClick={() => trainFaces.mutate()}
              data-testid="face-quick-recluster-btn"
            >
              {t("faceQuickActions.reclusterButton")}
            </Button>

            {isAdmin && (
              <Button
                variant="light"
                color="orange"
                leftSection={<IconTrash size={16} />}
                loading={rebuildFaces.isPending}
                disabled={queue.busy}
                onClick={openRebuild}
                data-testid="face-quick-rebuild-btn"
              >
                {t("faceQuickActions.rebuildButton")}
              </Button>
            )}
          </Group>
        </Stack>
      </SettingsCard>
    </>
  );
}
