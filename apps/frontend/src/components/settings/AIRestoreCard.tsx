import {
  Badge,
  Button,
  Collapse,
  Group,
  NumberInput,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconCode, IconPlugConnected, IconSparkles } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOptionalComponentsQuery } from "../../api_client/admin/hooks/useOptionalComponents";
import {
  useAIRestoreConfigQuery,
  useTestAIRestoreMutation,
  useUpdateAIRestoreConfigMutation,
} from "../../api_client/server/useAIRestore";
import { GuideLink } from "../common/GuideLink";
import { OptionalComponentModal } from "./OptionalComponentModal";
import { SettingsCard } from "./SettingsCard";

function formatVramGb(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 GB";
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function AIRestoreCard() {
  const { t } = useTranslation();
  const { data } = useAIRestoreConfigQuery();
  const update = useUpdateAIRestoreConfigMutation();
  const testConn = useTestAIRestoreMutation();
  const { data: components } = useOptionalComponentsQuery();
  const [workflowOpened, { toggle: toggleWorkflow }] = useDisclosure(false);
  const [componentModalOpen, { open: openComponentModal, close: closeComponentModal }] = useDisclosure(false);
  const comfyComp = components?.find(c => c.id === "comfyui") ?? null;

  const [comfyUrl, setComfyUrl] = useState("");
  const [launchPath, setLaunchPath] = useState("");
  const [idleMinutes, setIdleMinutes] = useState<number | string>(0);
  const [resolution, setResolution] = useState("512");
  const [frames, setFrames] = useState<number | string>(121);
  const [fps, setFps] = useState<number | string>(24);
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [workflowJson, setWorkflowJson] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setComfyUrl(data.comfyui_url ?? "http://127.0.0.1:8188");
    setLaunchPath(data.comfyui_launch_path ?? "");
    setIdleMinutes(data.comfyui_idle_shutdown_minutes ?? 0);
    setResolution(String(data.default_resolution ?? 512));
    setFrames(data.default_frames ?? 121);
    setFps(data.default_fps ?? 24);
    setPrompt(data.default_prompt ?? "");
    setNegativePrompt(data.default_negative_prompt ?? "");
    setWorkflowJson(data.workflow_json ?? "");
  }, [data]);

  if (!data) return null;

  const handleSave = () => {
    setSaveError(null);
    update.mutate(
      {
        comfyui_url: comfyUrl,
        comfyui_launch_path: launchPath,
        comfyui_idle_shutdown_minutes: Number(idleMinutes) || 0,
        default_resolution: Number(resolution),
        default_frames: Number(frames) || 121,
        default_fps: Number(fps) || 24,
        default_prompt: prompt,
        default_negative_prompt: negativePrompt,
        workflow_json: workflowJson,
      },
      {
        onError: err => {
          setSaveError(err instanceof Error ? err.message : t("airestore.saveFailed"));
        },
      }
    );
  };

  return (
    <SettingsCard>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconSparkles size={18} />
            <Title order={4}>{t("airestore.title")}</Title>
          </Group>
          <Group gap="sm">
            <GuideLink anchor="ai" />
            {comfyComp && (
              <Badge size="sm" variant="light" color={comfyComp.status === "installed" ? "green" : "gray"}>
                {t(`optionalComponents.status.${comfyComp.status}`)}
              </Badge>
            )}
            <Badge variant="light">{data.enabled ? t("airestore.statusEnabled") : t("airestore.statusOff")}</Badge>
          </Group>
        </Group>

        <Text size="sm" c="dimmed">
          {t("airestore.description")}
        </Text>

        <Switch
          label={t("airestore.enable")}
          checked={data.enabled}
          disabled={update.isPending}
          onChange={event => update.mutate({ enabled: event.currentTarget.checked })}
        />

        <Group align="flex-end" gap="xs" wrap="wrap">
          <TextInput
            label={t("airestore.comfyUrl")}
            placeholder="http://127.0.0.1:8188"
            value={comfyUrl}
            onChange={e => setComfyUrl(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 240 }}
          />
          <Button
            variant="light"
            leftSection={<IconPlugConnected size={16} />}
            loading={testConn.isPending}
            onClick={() => testConn.mutate(comfyUrl)}
          >
            {t("airestore.testConnection")}
          </Button>
          {comfyComp && comfyComp.status !== "installed" && (
            <Button variant="subtle" leftSection={<IconPlugConnected size={16} />} onClick={openComponentModal}>
              {t("optionalComponents.configureAi")}
            </Button>
          )}
        </Group>
        <TextInput
          label={t("airestore.launchPath")}
          value={launchPath}
          onChange={e => setLaunchPath(e.currentTarget.value)}
        />
        <NumberInput
          label={t("airestore.idleShutdown")}
          min={0}
          allowDecimal={false}
          value={idleMinutes}
          onChange={setIdleMinutes}
        />
        <OptionalComponentModal opened={componentModalOpen} onClose={closeComponentModal} component={comfyComp} />

        {testConn.data && (
          <Text size="xs" c={testConn.data.reachable ? "green" : "red"}>
            {testConn.data.reachable
              ? `${t("airestore.connected")} ${testConn.data.comfyui_version ? `v${testConn.data.comfyui_version}` : ""} ${
                  testConn.data.devices[0]
                    ? `· ${testConn.data.devices[0].name} (${formatVramGb(testConn.data.devices[0].vram_total)})`
                    : ""
                }`
              : `${t("airestore.connectFailed")}: ${testConn.data.error ?? ""}`}
          </Text>
        )}

        <Group gap="md" wrap="wrap" align="flex-end">
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t("airestore.defaultResolution")}
            </Text>
            <SegmentedControl
              size="xs"
              value={resolution}
              onChange={setResolution}
              data={[
                { value: "512", label: "512×512" },
                { value: "768", label: "768×768" },
              ]}
            />
          </Stack>
          <NumberInput
            label={t("airestore.defaultFrames")}
            min={1}
            max={241}
            value={frames}
            onChange={setFrames}
            w={130}
          />
          <NumberInput label={t("airestore.defaultFps")} min={1} max={60} value={fps} onChange={setFps} w={100} />
        </Group>

        <TextInput
          label={t("airestore.defaultPrompt")}
          value={prompt}
          onChange={e => setPrompt(e.currentTarget.value)}
        />
        <TextInput
          label={t("airestore.defaultNegativePrompt")}
          value={negativePrompt}
          onChange={e => setNegativePrompt(e.currentTarget.value)}
        />

        <Group justify="space-between" wrap="wrap">
          <Button variant="subtle" size="xs" leftSection={<IconCode size={14} />} onClick={toggleWorkflow}>
            {workflowOpened ? t("airestore.hideWorkflow") : t("airestore.editWorkflow")}
          </Button>
          <Button size="sm" loading={update.isPending} onClick={handleSave}>
            {t("airestore.save")}
          </Button>
        </Group>

        {saveError && (
          <Text size="xs" c="red">
            {saveError}
          </Text>
        )}

        <Collapse expanded={workflowOpened}>
          <Stack gap="xs" pt="xs">
            <Group justify="space-between" wrap="wrap">
              <Text size="xs" c="dimmed">
                {t("airestore.workflowPlaceholders")}
              </Text>
              <Button
                variant="default"
                size="compact-xs"
                onClick={() => setWorkflowJson(data.default_workflow_template ?? "")}
              >
                {t("airestore.loadLtxTemplate")}
              </Button>
            </Group>
            <Textarea
              minRows={8}
              maxRows={16}
              autosize
              placeholder={t("airestore.workflowPlaceholderText")}
              value={workflowJson}
              onChange={e => setWorkflowJson(e.currentTarget.value)}
              styles={{ input: { fontFamily: "monospace", fontSize: 12 } }}
            />
          </Stack>
        </Collapse>
      </Stack>
    </SettingsCard>
  );
}
