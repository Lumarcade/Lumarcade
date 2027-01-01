import type { IdleRecognitionStage } from "@librephotos/api-client";
import { Badge, Button, Group, Progress, Stack, Text, Title } from "@mantine/core";
import { IconPlayerPlay, IconSparkles } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  useIdleRecognitionStatusQuery,
  useRunIdleRecognitionNowMutation,
} from "../../api_client/jobs/hooks/useIdleRecognitionStatus";
import { notification } from "../../service/notifications";
import { parseInstant } from "../../util/dateUtils";
import { SettingsCard } from "./SettingsCard";

function stageLabel(t: ReturnType<typeof useTranslation>["t"], stage?: IdleRecognitionStage | null): string {
  switch (stage) {
    case "aigc":
      return t("idleRecognition.stageAigc");
    case "nsfw":
      return t("idleRecognition.stageNsfw");
    case "video_frames":
      return t("idleRecognition.stageVideoFrames");
    case null:
    case undefined:
      return t("idleRecognition.stageDefault");
  }
}

export function IdleRecognitionControlCard() {
  const { t } = useTranslation();
  const { data } = useIdleRecognitionStatusQuery();
  const runNow = useRunIdleRecognitionNowMutation();

  const active = Boolean(data?.active);
  const pendingCount = data?.pending_count ?? 0;
  const processed = data?.processed ?? 0;
  const total = data?.total ?? 0;
  const remaining = data?.remaining ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  const parsedLastRun = data?.last_auto_run_at ? parseInstant(data.last_auto_run_at) : null;
  const lastRunAt = parsedLastRun?.isValid ? parsedLastRun.toFormat("yyyy-LL-dd HH:mm") : null;

  const handleRunNow = async () => {
    try {
      const res = await runNow.mutateAsync();
      if (res.started) {
        notification.success(t("idleRecognition.runNowStarted"));
      } else if (res.already_running) {
        notification.success(t("idleRecognition.runNowAlreadyRunning"));
      } else {
        notification.success(t("idleRecognition.runNowEmpty"));
      }
    } catch {
      notification.error(t("idleRecognition.runNowFailed"));
    }
  };

  return (
    <SettingsCard data-testid="idle-recognition-control-card">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconSparkles size={18} />
            <Title order={4}>{t("idleRecognition.title")}</Title>
          </Group>
          <Badge variant="light" color={active ? "brand" : "gray"} data-testid="idle-recognition-state-badge">
            {active ? stageLabel(t, data?.stage) : t("idleRecognition.statusIdle")}
          </Badge>
        </Group>

        <Text size="sm" c="dimmed">
          {t("idleRecognition.readonlyHint")}
        </Text>

        <Group justify="space-between" wrap="wrap" gap="sm" align="center">
          <Stack gap={2}>
            <Text size="sm" fw={500} data-testid="idle-recognition-pending-count">
              {t("idleRecognition.pendingCount", { count: pendingCount })}
            </Text>
            <Text size="xs" c="dimmed">
              {lastRunAt
                ? t("idleRecognition.lastRunAt", {
                    time: lastRunAt,
                    summary: data?.last_auto_run_summary || t("idleRecognition.stageDefault"),
                  })
                : t("idleRecognition.neverRun")}
            </Text>
          </Stack>
          <Button
            size="sm"
            variant="light"
            leftSection={<IconPlayerPlay size={15} />}
            loading={runNow.isPending}
            disabled={active || pendingCount === 0}
            onClick={() => void handleRunNow()}
            data-testid="idle-recognition-run-now-btn"
          >
            {t("idleRecognition.runNow")}
          </Button>
        </Group>

        {active && (
          <Stack gap={4}>
            <Progress value={pct} size="sm" radius="xl" />
            <Text size="xs" c="dimmed">
              {t("idleRecognition.progressDetail", { processed, total, remaining })}
            </Text>
          </Stack>
        )}
      </Stack>
    </SettingsCard>
  );
}
