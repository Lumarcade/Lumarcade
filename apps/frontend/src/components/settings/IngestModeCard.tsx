import { Badge, Button, Collapse, Group, Select, Stack, Switch, Text, Title } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconBolt, IconChevronDown, IconChevronUp, IconSparkles } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  useIngestModeQuery,
  useTriggerIngestBackfillMutation,
  useUpdateIngestModeMutation,
} from "../../api_client/settings/hooks/useIngestMode";
import { notification } from "../../service/notifications";
import { isPrivateDoor } from "../../util/privateDoor";
import { SettingsCard } from "./SettingsCard";

const SCHEDULE_HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${String(hour).padStart(2, "0")}:00`,
}));

export function IngestModeCard({ compact = false }: Readonly<{ compact?: boolean }> = {}) {
  const { t } = useTranslation();
  const [expanded, { toggle }] = useDisclosure(!compact);
  const { data: status, isLoading } = useIngestModeQuery();
  const updateMode = useUpdateIngestModeMutation();
  const backfill = useTriggerIngestBackfillMutation();

  if (isPrivateDoor() || isLoading || !status) {
    return null;
  }

  const canEdit = status.can_edit;
  const pendingTotal = status.pending.total;

  const handlePatch = (patch: {
    fast_ingest_only?: boolean;
    fast_ingest_probe_hdr?: boolean;
    ai_enrich_schedule_enabled?: boolean;
    ai_enrich_schedule_hour?: number;
  }) => {
    updateMode.mutate(patch, {
      onError: () => {
        notification.requestFailed(t("ingestMode.title"), t("ingestMode.saveError"));
      },
    });
  };

  const handleBackfill = () => {
    backfill.mutate(undefined, {
      onSuccess: res => {
        notification.info(
          res.total_queued > 0
            ? t("ingestMode.backfillQueued", { count: res.total_queued })
            : t("ingestMode.backfillNothing"),
          { title: t("ingestMode.backfillTitle") }
        );
      },
      onError: () => {
        notification.requestFailed(t("ingestMode.backfillTitle"), t("ingestMode.backfillError"));
      },
    });
  };

  return (
    <SettingsCard data-testid="ingest-mode-card">
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap">
          <Group gap="xs">
            <IconBolt size={18} />
            <Title order={4}>{t("ingestMode.title")}</Title>
            <Badge variant="light" color={status.fast_ingest_only ? undefined : "gray"} size="sm">
              {status.fast_ingest_only ? t("ingestMode.modeFast") : t("ingestMode.modeFull")}
            </Badge>
            <Badge variant="light" color={pendingTotal > 0 ? "orange" : "green"} size="sm">
              {t("ingestMode.pendingBadge", { count: pendingTotal })}
            </Badge>
          </Group>

          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              leftSection={<IconSparkles size={14} />}
              loading={backfill.isPending}
              disabled={pendingTotal === 0}
              onClick={handleBackfill}
            >
              {t("ingestMode.backfillNow")}
            </Button>
            {compact && (
              <Button
                size="xs"
                variant="subtle"
                rightSection={expanded ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                onClick={toggle}
              >
                {expanded ? t("ingestMode.collapse") : t("ingestMode.expand")}
              </Button>
            )}
          </Group>
        </Group>

        <Collapse expanded={expanded}>
          <Stack gap="sm" pt="xs">
            <Switch
              label={t("ingestMode.fastOnlyLabel")}
              description={t("ingestMode.fastOnlyDesc")}
              checked={status.fast_ingest_only}
              disabled={!canEdit || updateMode.isPending}
              onChange={event => handlePatch({ fast_ingest_only: event.currentTarget.checked })}
            />

            <Switch
              label={t("ingestMode.probeHdrLabel")}
              description={t("ingestMode.probeHdrDesc")}
              checked={status.fast_ingest_probe_hdr}
              disabled={!canEdit || updateMode.isPending}
              onChange={event => handlePatch({ fast_ingest_probe_hdr: event.currentTarget.checked })}
            />

            <Group justify="space-between" align="flex-end" wrap="wrap">
              <Switch
                label={t("ingestMode.scheduleLabel")}
                description={t("ingestMode.scheduleDesc")}
                checked={status.ai_enrich_schedule_enabled}
                disabled={!canEdit || updateMode.isPending}
                onChange={event =>
                  handlePatch({
                    ai_enrich_schedule_enabled: event.currentTarget.checked,
                  })
                }
              />

              <Select
                label={t("ingestMode.scheduleHourLabel")}
                data={SCHEDULE_HOUR_OPTIONS}
                value={String(status.ai_enrich_schedule_hour)}
                disabled={!canEdit || !status.ai_enrich_schedule_enabled || updateMode.isPending}
                allowDeselect={false}
                w={120}
                onChange={value => {
                  if (value !== null) {
                    handlePatch({ ai_enrich_schedule_hour: Number(value) });
                  }
                }}
              />
            </Group>

            <Text size="xs" c="dimmed">
              {t("ingestMode.pendingBreakdown", {
                total: pendingTotal,
                tags: status.pending.tags,
                clip: status.pending.clip,
                faces: status.pending.faces,
                ocr: status.pending.ocr,
              })}
            </Text>
          </Stack>
        </Collapse>
      </Stack>
    </SettingsCard>
  );
}
