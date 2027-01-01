import { vaultKeys, type VaultItem } from "@librephotos/api-client";
import { Alert, Button, Group, Modal, Progress, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { IconCheck, IconPlayerPlay, IconSparkles } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useStartVaultAIRestoreMutation,
  useStartVaultComfyUIMutation,
  useVaultAIRestoreJobQuery,
} from "../../api_client/vault/hooks";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  item: VaultItem | null;
  grant: string;
}>;

const DEFAULT_REGION = { left: 0.2, top: 0.2, right: 0.8, bottom: 0.8 };

export function VaultAIRestoreModal({ opened, onClose, item, grant }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isVideo = item?.media_type === "video";

  const [resolution, setResolution] = useState("512");
  const [frames, setFrames] = useState("49");
  const [prompt, setPrompt] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [comfyMessage, setComfyMessage] = useState<string | null>(null);
  const [comfyError, setComfyError] = useState<string | null>(null);

  const startComfy = useStartVaultComfyUIMutation(grant);
  const startRestore = useStartVaultAIRestoreMutation(grant);
  const jobQuery = useVaultAIRestoreJobQuery(grant, jobId);

  useEffect(() => {
    if (!opened) {
      setJobId(null);
      setComfyMessage(null);
      setComfyError(null);
      return;
    }
    setJobId(null);
    setComfyMessage(null);
    setComfyError(null);
    setPrompt("");
  }, [opened, item?.id]);

  const job = jobQuery.data;
  useEffect(() => {
    if (job?.finished && !job.failed) {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.all });
    }
  }, [job?.finished, job?.failed, queryClient]);

  if (!opened || !item) return null;

  const isRunning = Boolean(jobId && (!job || !job.finished));
  const progressPct =
    job && job.progress_target > 0 ? Math.min(100, Math.round((job.progress_current / job.progress_target) * 100)) : 0;

  const handleStartComfy = () => {
    setComfyMessage(null);
    setComfyError(null);
    startComfy.mutate(undefined, {
      onSuccess: res => {
        if (res.ready) setComfyMessage(t("vault.aiRestoreComfyReady"));
        else setComfyError(t("vault.aiRestoreComfyFailed", { error: res.error ?? "unavailable" }));
      },
      onError: err => {
        setComfyError(t("vault.aiRestoreComfyFailed", { error: err instanceof Error ? err.message : "error" }));
      },
    });
  };

  const handleSubmit = () => {
    startRestore.mutate(
      {
        itemId: item.id,
        region: DEFAULT_REGION,
        resolution: Number(resolution),
        frames: isVideo ? Number(frames) : 1,
        fps: 24,
        start_time: 0,
        prompt: prompt.trim() || undefined,
      },
      {
        onSuccess: res => setJobId(res.job_id),
      }
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="md"
      centered
      title={
        <Group gap="xs">
          <IconSparkles size={18} />
          <Text fw={600}>{t("vault.aiRestoreTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t("vault.aiRestoreHint")}
        </Text>

        <Text size="sm" fw={500} truncate title={item.name}>
          {item.name}
        </Text>

        <Group justify="space-between" wrap="wrap">
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlayerPlay size={14} />}
            loading={startComfy.isPending}
            disabled={isRunning}
            onClick={handleStartComfy}
          >
            {t("vault.aiRestoreStartComfy")}
          </Button>
          {comfyMessage ? (
            <Text size="xs" c="green">
              {comfyMessage}
            </Text>
          ) : null}
        </Group>

        {comfyError ? (
          <Alert color="orange" variant="light">
            <Text size="xs">{comfyError}</Text>
          </Alert>
        ) : null}

        <Group gap="md" wrap="wrap">
          <Stack gap={4}>
            <Text size="xs" fw={500}>
              {t("airestore.resolutionLabel")}
            </Text>
            <SegmentedControl
              size="xs"
              value={resolution}
              disabled={isRunning}
              onChange={setResolution}
              data={[
                { value: "512", label: "512" },
                { value: "768", label: "768" },
              ]}
            />
          </Stack>
          {isVideo ? (
            <Stack gap={4}>
              <Text size="xs" fw={500}>
                {t("airestore.framesLabel")}
              </Text>
              <SegmentedControl
                size="xs"
                value={frames}
                disabled={isRunning}
                onChange={setFrames}
                data={[
                  { value: "49", label: "49" },
                  { value: "97", label: "97" },
                  { value: "121", label: "121" },
                ]}
              />
            </Stack>
          ) : null}
        </Group>

        <TextInput
          label={t("vault.aiRestorePrompt")}
          value={prompt}
          disabled={isRunning}
          onChange={e => setPrompt(e.currentTarget.value)}
        />

        {isRunning ? (
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              {job?.progress_step ?? t("vault.loading")}
            </Text>
            <Progress value={progressPct || 15} animated striped />
          </Stack>
        ) : null}

        {job?.finished && !job.failed ? (
          <Alert color="green" icon={<IconCheck size={16} />}>
            <Text size="xs">{t("vault.aiRestoreDone")}</Text>
          </Alert>
        ) : null}

        {job?.failed ? (
          <Alert color="red" variant="light">
            <Text size="xs">{t("vault.aiRestoreFailed", { error: job.error ?? "error" })}</Text>
          </Alert>
        ) : null}

        {startRestore.isError ? (
          <Alert color="red" variant="light">
            <Text size="xs">
              {t("vault.aiRestoreFailed", {
                error: startRestore.error instanceof Error ? startRestore.error.message : "error",
              })}
            </Text>
          </Alert>
        ) : null}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("close")}
          </Button>
          <Button loading={startRestore.isPending} disabled={isRunning} onClick={handleSubmit}>
            {t("vault.aiRestoreSubmit")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
