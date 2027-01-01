import { Alert, Badge, Button, Code, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { IconAlertCircle, IconCheck, IconDownload, IconPlugConnected, IconRefresh, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  useCancelOptionalComponentMutation,
  useInstallOptionalComponentMutation,
  useStartComfyUIMutation,
  type OptionalComponentInfo,
} from "../../api_client/admin/hooks/useOptionalComponents";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  component: OptionalComponentInfo | null;
}>;

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const COMPONENT_NAME_KEY = {
  portrait_landmarks: "optionalComponents.items.portrait_landmarks.name",
  cloudflared: "optionalComponents.items.cloudflared.name",
  comfyui: "optionalComponents.items.comfyui.name",
  aigc_detector: "optionalComponents.items.aigc_detector.name",
  nsfw_detector: "optionalComponents.items.nsfw_detector.name",
  watermark_remover: "optionalComponents.items.watermark_remover.name",
} as const;

function isKnownComponentId(id: string): id is keyof typeof COMPONENT_NAME_KEY {
  return id in COMPONENT_NAME_KEY;
}

export function OptionalComponentModal({ opened, onClose, component }: Props) {
  const { t } = useTranslation();
  const install = useInstallOptionalComponentMutation();
  const cancel = useCancelOptionalComponentMutation();
  const startComfyUI = useStartComfyUIMutation();

  if (!component) return null;

  const isDownloading = component.status === "downloading" || component.status === "verifying";
  const isInstalled = component.status === "installed";
  const isConfiguredOffline = component.status === "configured_offline";
  const canStart = component.id === "comfyui" && isConfiguredOffline && component.can_auto_start;
  const isError = component.status === "error";
  const isServiceCheck = component.kind === "service";
  const displayName = isKnownComponentId(component.id) ? t(COMPONENT_NAME_KEY[component.id]) : component.name;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        isServiceCheck
          ? t("optionalComponents.checkConfirmTitle")
          : t("optionalComponents.confirmTitle", {
              name: displayName,
            })
      }
      centered
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {isServiceCheck ? t("optionalComponents.checkConfirmBody") : t("optionalComponents.confirmBody")}
        </Text>

        <Stack gap={6}>
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {t("optionalComponents.source")}
            </Text>
            <Code style={{ maxWidth: "70%", overflow: "hidden", textOverflow: "ellipsis" }}>
              {component.source_url}
            </Code>
          </Group>
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {t("optionalComponents.estimatedSize")}
            </Text>
            <Badge variant="light" color="gray">
              ~{component.estimated_size_mb} MB
            </Badge>
          </Group>
        </Stack>

        {isDownloading && (
          <Stack gap={6} data-testid="optional-component-progress">
            <Group justify="space-between">
              <Text size="xs" fw={500}>
                {t(`optionalComponents.status.${component.status}`)}
              </Text>
              <Text size="xs" c="dimmed">
                {component.total_bytes > 0
                  ? `${formatMb(component.downloaded_bytes)} / ${formatMb(component.total_bytes)} (${component.percent}%)`
                  : `${component.percent}%`}
              </Text>
            </Group>
            <Progress value={component.percent} animated />
          </Stack>
        )}

        {isConfiguredOffline && (
          <Alert color="orange" icon={<IconAlertCircle size={16} />} data-testid="optional-component-offline">
            {t("optionalComponents.configuredOfflineHint")}
          </Alert>
        )}

        {(startComfyUI.isError || (startComfyUI.data && !startComfyUI.data.ready)) && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} data-testid="comfyui-start-error">
            {t("optionalComponents.autoStartFailed")}
          </Alert>
        )}

        {isError && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} data-testid="optional-component-error">
            {component.error === "comfyui_unreachable"
              ? t("optionalComponents.errors.comfyui_unreachable")
              : component.error || t("optionalComponents.status.error")}
          </Alert>
        )}

        {isInstalled && (
          <Alert color="green" icon={<IconCheck size={16} />} data-testid="optional-component-ready">
            {t("optionalComponents.readyMessage")}
          </Alert>
        )}

        <Group justify="flex-end" gap="xs">
          {isDownloading ? (
            <Button
              color="red"
              variant="light"
              leftSection={<IconX size={16} />}
              loading={cancel.isPending}
              onClick={() => cancel.mutate(component.id)}
              data-testid="optional-component-cancel-btn"
            >
              {t("optionalComponents.cancelDownload")}
            </Button>
          ) : isInstalled ? (
            <Button onClick={onClose} data-testid="optional-component-done-btn">
              {t("optionalComponents.close")}
            </Button>
          ) : (
            <>
              <Button variant="subtle" color="gray" onClick={onClose}>
                {t("cancel")}
              </Button>
              {canStart && (
                <Button
                  loading={startComfyUI.isPending}
                  onClick={() => startComfyUI.mutate()}
                  data-testid="comfyui-auto-start"
                >
                  {startComfyUI.isPending ? t("optionalComponents.autoStarting") : t("optionalComponents.autoStart")}
                </Button>
              )}
              <Button
                leftSection={
                  isError ? (
                    <IconRefresh size={16} />
                  ) : isServiceCheck ? (
                    <IconPlugConnected size={16} />
                  ) : (
                    <IconDownload size={16} />
                  )
                }
                loading={install.isPending}
                onClick={() => install.mutate(component.id)}
                data-testid="optional-component-start-btn"
              >
                {isError
                  ? t("optionalComponents.retry")
                  : isServiceCheck
                    ? t("optionalComponents.checkLocal")
                    : t("optionalComponents.startDownload")}
              </Button>
            </>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
