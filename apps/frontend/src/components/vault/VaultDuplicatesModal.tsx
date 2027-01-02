import { Alert, Badge, Button, Group, Modal, Progress, SimpleGrid, Stack, Text } from "@mantine/core";
import { IconCheck, IconCopy, IconPhoto, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useResolveVaultDuplicatesMutation, useVaultDuplicatesQuery } from "../../api_client/vault/hooks";
import { Panel } from "../common/surfaces/Panel";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  grant: string;
}>;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function VaultDuplicatesModal({ opened, onClose, grant }: Props) {
  const { t } = useTranslation();
  const [resolvedCount, setResolvedCount] = useState<number | null>(null);
  const duplicates = useVaultDuplicatesQuery(grant, opened);
  const resolveMutation = useResolveVaultDuplicatesMutation(grant, { reportsErrors: true });

  if (!opened) return null;

  const groups = duplicates.data?.groups ?? [];
  const totalReclaimable = duplicates.data?.total_reclaimable_size ?? 0;
  const scanning = Boolean(duplicates.data?.scanning);
  const scannedCount = duplicates.data?.scanned_count ?? 0;
  const totalCandidates = duplicates.data?.total_candidates ?? 0;
  const scanPercent = totalCandidates > 0 ? Math.min(100, Math.round((scannedCount / totalCandidates) * 100)) : 100;

  const resolveGroup = (groupItems: { id: number }[], keepId: number) => {
    const trashIds = groupItems.map(i => i.id).filter(id => id !== keepId);
    if (trashIds.length === 0) return;
    resolveMutation.mutate(
      { trashIds, keepId },
      {
        onSuccess: res => setResolvedCount(res.trashed),
      }
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      centered
      title={
        <Group gap="xs">
          <IconCopy size={18} />
          <Text fw={600}>{t("vault.duplicatesTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Text size="xs" c="dimmed">
            {t("vault.duplicatesDesc")}
          </Text>
          {totalReclaimable > 0 ? (
            <Badge variant="light" color="brand">
              {t("vault.duplicatesReclaimable", { size: formatBytes(totalReclaimable) })}
            </Badge>
          ) : null}
        </Group>

        {resolvedCount !== null ? (
          <Alert color="green" icon={<IconCheck size={16} />} withCloseButton onClose={() => setResolvedCount(null)}>
            <Text size="xs">{t("vault.duplicatesResolved", { count: resolvedCount })}</Text>
          </Alert>
        ) : null}

        {duplicates.isError ? (
          <Alert color="red" variant="light">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{t("vault.duplicatesLoadError")}</Text>
              <Button size="xs" variant="light" color="red" onClick={() => void duplicates.refetch()}>
                {t("vault.retryBtn")}
              </Button>
            </Stack>
          </Alert>
        ) : duplicates.isPending ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.loading")}
          </Text>
        ) : scanning ? (
          <Panel p="md">
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                {t("vault.duplicatesScanningTitle")}
              </Text>
              <Progress value={scanPercent} animated striped={totalCandidates === 0} />
              <Text size="xs" c="dimmed">
                {totalCandidates > 0
                  ? t("vault.duplicatesScanningProgress", { scanned: scannedCount, total: totalCandidates })
                  : t("vault.duplicatesScanningHint")}
              </Text>
            </Stack>
          </Panel>
        ) : groups.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.duplicatesEmpty")}
          </Text>
        ) : (
          <Stack gap="md" mah="62vh" style={{ overflowY: "auto" }}>
            {groups.map(group => (
              <Panel key={group.group_id} p="sm">
                <Stack gap="xs">
                  <Group justify="space-between" wrap="wrap">
                    <Badge color={group.match_type === "exact" ? "orange" : "brand"} variant="light">
                      {group.match_type === "exact" ? t("vault.duplicatesExact") : t("vault.duplicatesVisual")}
                    </Badge>
                    <Button
                      size="compact-xs"
                      color="red"
                      variant="light"
                      leftSection={<IconTrash size={14} />}
                      loading={resolveMutation.isPending}
                      onClick={() => resolveGroup(group.items, group.recommended_keep_id)}
                    >
                      {t("vault.duplicatesResolve")}
                    </Button>
                  </Group>
                  <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="xs">
                    {group.items.map(item => {
                      const isKeep = item.id === group.recommended_keep_id;
                      return (
                        <Panel key={item.id} p={6}>
                          <Stack gap={4}>
                            <div
                              style={{
                                aspectRatio: "1",
                                overflow: "hidden",
                                borderRadius: 4,
                                background: "var(--mantine-color-dark-6)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              {item.thumb_url ? (
                                <img
                                  src={item.thumb_url}
                                  alt={item.name}
                                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                />
                              ) : (
                                <IconPhoto size={20} />
                              )}
                            </div>
                            <Text size="xs" truncate title={item.name}>
                              {item.name}
                            </Text>
                            <Group justify="space-between" gap={4}>
                              <Text size="xs" c="dimmed">
                                {formatBytes(item.size)}
                              </Text>
                              {isKeep ? (
                                <Badge size="xs" color="green" variant="light">
                                  {t("vault.duplicatesKeepBadge")}
                                </Badge>
                              ) : null}
                            </Group>
                          </Stack>
                        </Panel>
                      );
                    })}
                  </SimpleGrid>
                </Stack>
              </Panel>
            ))}
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
