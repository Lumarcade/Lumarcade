import { Alert, Badge, Button, Group, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { IconCheck, IconEyeOff, IconPhoto, IconScan, IconSparkles, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useActionVaultReviewMutation,
  useScanVaultReviewMutation,
  useVaultReviewQuery,
} from "../../api_client/vault/hooks";
import { Panel } from "../common/surfaces/Panel";

type ReviewStatus = "pending" | "confirmed" | "ignored";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  grant: string;
  albumId: number | null;
}>;

export function VaultReviewModal({ opened, onClose, grant, albumId }: Props) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ReviewStatus>("pending");
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  const reviewQuery = useVaultReviewQuery(grant, status, albumId, opened);
  const scanMutation = useScanVaultReviewMutation(grant, { reportsErrors: true });
  const actionMutation = useActionVaultReviewMutation(grant, { reportsErrors: true });

  if (!opened) return null;

  const entries = reviewQuery.data?.items ?? [];
  const unscanned = reviewQuery.data?.unscanned_count ?? 0;
  const modelInstalled = reviewQuery.data?.aigc_model_installed ?? false;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      centered
      title={
        <Group gap="xs">
          <IconSparkles size={18} />
          <Text fw={600}>{t("vault.reviewTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t("vault.reviewDesc")}
        </Text>

        {!modelInstalled ? (
          <Alert color="brand" variant="light" py="xs">
            <Text size="xs">{t("vault.reviewModelMissing")}</Text>
          </Alert>
        ) : null}

        <Group justify="space-between" wrap="wrap" gap="xs">
          <SegmentedControl
            size="xs"
            value={status}
            onChange={v => setStatus(v as ReviewStatus)}
            data={[
              { value: "pending", label: t("vault.reviewPending") },
              { value: "confirmed", label: t("vault.reviewConfirmed") },
              { value: "ignored", label: t("vault.reviewIgnored") },
            ]}
          />
          <Group gap="xs">
            <Text size="xs" c="dimmed">
              {t("vault.reviewUnscanned", { count: unscanned })}
            </Text>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconScan size={14} />}
              loading={scanMutation.isPending}
              onClick={() =>
                scanMutation.mutate(
                  { albumId, limit: 20 },
                  {
                    onSuccess: res =>
                      setScanMsg(t("vault.reviewScanDone", { scanned: res.scanned, remaining: res.remaining })),
                  }
                )
              }
            >
              {t("vault.reviewScanBtn")}
            </Button>
          </Group>
        </Group>

        {scanMsg ? (
          <Alert color="green" variant="light" withCloseButton onClose={() => setScanMsg(null)}>
            <Text size="xs">{scanMsg}</Text>
          </Alert>
        ) : null}

        {reviewQuery.isPending ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.loading")}
          </Text>
        ) : entries.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.reviewEmpty")}
          </Text>
        ) : (
          <Stack gap="xs" mah="55vh" style={{ overflowY: "auto" }}>
            {entries.map(entry => (
              <Panel key={entry.item.id} p="xs">
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: 6,
                        overflow: "hidden",
                        flexShrink: 0,
                        background: "var(--mantine-color-dark-6)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {entry.item.thumb_url ? (
                        <img
                          src={entry.item.thumb_url}
                          alt={entry.item.name}
                          style={{ width: "100%", height: "100%", objectFit: "cover" }}
                        />
                      ) : (
                        <IconPhoto size={18} />
                      )}
                    </div>
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text size="xs" fw={600} truncate>
                        {entry.item.name}
                      </Text>
                      <Group gap={6}>
                        <Badge size="xs" color="orange" variant="light">
                          {`${Math.round(entry.aigc_score * 100)}%`}
                        </Badge>
                        {entry.aigc_source ? (
                          <Badge size="xs" variant="outline" color="gray">
                            {entry.aigc_source}
                          </Badge>
                        ) : null}
                      </Group>
                    </Stack>
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <Button
                      size="compact-xs"
                      variant="light"
                      leftSection={<IconCheck size={12} />}
                      loading={actionMutation.isPending}
                      onClick={() => actionMutation.mutate({ itemIds: [entry.item.id], action: "confirm" })}
                    >
                      {t("vault.reviewConfirm")}
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="gray"
                      leftSection={<IconEyeOff size={12} />}
                      loading={actionMutation.isPending}
                      onClick={() => actionMutation.mutate({ itemIds: [entry.item.id], action: "ignore" })}
                    >
                      {t("vault.reviewIgnore")}
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="red"
                      leftSection={<IconTrash size={12} />}
                      loading={actionMutation.isPending}
                      onClick={() => actionMutation.mutate({ itemIds: [entry.item.id], action: "trash" })}
                    >
                      {t("vault.reviewTrash")}
                    </Button>
                  </Group>
                </Group>
              </Panel>
            ))}
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
