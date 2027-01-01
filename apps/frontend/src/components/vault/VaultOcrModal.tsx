import type { VaultItem } from "@librephotos/api-client";
import { Alert, Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconFileText, IconPhoto, IconScan, IconSearch } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useScanVaultOcrMutation, useVaultOcrQuery } from "../../api_client/vault/hooks";
import { Panel } from "../common/surfaces/Panel";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  grant: string;
  albumId: number | null;
  onOpenItem: (item: VaultItem) => void;
}>;

export function VaultOcrModal({ opened, onClose, grant, albumId, onOpenItem }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  const ocrQuery = useVaultOcrQuery(grant, query, albumId, opened);
  const scanMutation = useScanVaultOcrMutation(grant, { reportsErrors: true });

  if (!opened) return null;

  const entries = ocrQuery.data?.items ?? [];
  const scannedCount = ocrQuery.data?.scanned_count ?? 0;
  const unscannedCount = ocrQuery.data?.unscanned_count ?? 0;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      centered
      title={
        <Group gap="xs">
          <IconFileText size={18} />
          <Text fw={600}>{t("vault.ocrTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t("vault.ocrDesc")}
        </Text>

        <Group gap="xs" align="flex-end" wrap="wrap">
          <TextInput
            style={{ flex: 1, minWidth: 200 }}
            leftSection={<IconSearch size={15} />}
            placeholder={t("vault.ocrSearchPlaceholder")}
            value={query}
            onChange={e => setQuery(e.currentTarget.value)}
          />
          <Button
            variant="light"
            leftSection={<IconScan size={15} />}
            loading={scanMutation.isPending}
            onClick={() =>
              scanMutation.mutate(
                { albumId, limit: 20 },
                {
                  onSuccess: res =>
                    setScanMsg(t("vault.ocrScanDone", { scanned: res.scanned, remaining: res.remaining })),
                }
              )
            }
          >
            {t("vault.ocrScanBtn")}
          </Button>
        </Group>

        <Text size="xs" c="dimmed">
          {t("vault.ocrScannedStats", { scanned: scannedCount, unscanned: unscannedCount })}
        </Text>

        {scanMsg ? (
          <Alert color="green" variant="light" withCloseButton onClose={() => setScanMsg(null)}>
            <Text size="xs">{scanMsg}</Text>
          </Alert>
        ) : null}

        {ocrQuery.isPending ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.loading")}
          </Text>
        ) : entries.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" py="lg">
            {t("vault.ocrEmpty")}
          </Text>
        ) : (
          <Stack gap="xs" mah="55vh" style={{ overflowY: "auto" }}>
            {entries.map(entry => (
              <Panel key={entry.item.id} p="xs" style={{ cursor: "pointer" }} onClick={() => onOpenItem(entry.item)}>
                <Group gap="sm" wrap="nowrap" align="flex-start">
                  <div
                    style={{
                      width: 56,
                      height: 56,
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
                  <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Text size="xs" fw={600} truncate>
                      {entry.item.name}
                    </Text>
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {entry.snippet}
                    </Text>
                  </Stack>
                </Group>
              </Panel>
            ))}
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
