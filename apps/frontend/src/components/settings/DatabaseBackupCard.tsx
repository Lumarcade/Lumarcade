import { Button, Group, Stack, Table, Text, TextInput } from "@mantine/core";
import { IconDatabaseExport } from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import {
  useBackupDatabaseMutation,
  useDatabaseBackupsQuery,
  useExportDatabaseBackupMutation,
} from "../../api_client/admin/hooks";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { notification } from "../../service/notifications";
import { formatPhotoDateTime } from "../../util/dateUtils";
import { isPrivateDoor } from "../../util/privateDoor";
import { PageLoader } from "../common/PageLoader";
import { RecoveryPanel } from "./RecoveryPanel";
import { SettingsCard } from "./SettingsCard";

/** How a backup's size reads on the card. */
function size(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

export function DatabaseBackupCard() {
  const user = useCurrentUserSelfDetailsQuery();
  if (!user.data?.is_superuser || isPrivateDoor()) return null;
  return (
    <Stack>
      <SettingsCard>
        <RecoveryPanel />
      </SettingsCard>
      <DatabaseCopies />
    </Stack>
  );
}

function DatabaseCopies() {
  const { t } = useTranslation();
  const backups = useDatabaseBackupsQuery();
  const run = useBackupDatabaseMutation();
  const exportBackup = useExportDatabaseBackupMutation();
  const [exportDir, setExportDir] = React.useState("");

  if (backups.isLoading) {
    return (
      <SettingsCard>
        <PageLoader />
      </SettingsCard>
    );
  }
  const rows = backups.data?.backups ?? [];
  return (
    <SettingsCard>
      <Stack gap="sm">
        <Text fw={600}>{t("recovery.legacy")}</Text>
        {rows.length === 0 ? (
          <Text size="sm">{t("settings.databasebackupnone")}</Text>
        ) : (
          <Table striped withTableBorder fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("settings.databasebackupwhen")}</Table.Th>
                <Table.Th>{t("settings.databasebackupsize")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map(row => (
                <Table.Tr key={row.name}>
                  <Table.Td>{formatPhotoDateTime(row.created_at)}</Table.Td>
                  <Table.Td>{size(row.size_bytes / (1024 * 1024))}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Group>
          <Button
            leftSection={<IconDatabaseExport size={16} />}
            loading={run.isPending}
            onClick={() =>
              run.mutate(undefined, {
                onSuccess: answer => notification.success(answer.message || t("settings.databasebackupran")),
              })
            }
          >
            {t("settings.databasebackupbutton")}
          </Button>
        </Group>
        <Group gap="xs" align="flex-end">
          <TextInput
            label={t("databasebackup.exportlabel")}
            description={t("databasebackup.exporthint")}
            value={exportDir}
            onChange={event => setExportDir(event.currentTarget.value)}
            flex={1}
          />
          <Button
            variant="light"
            loading={exportBackup.isPending}
            onClick={() => exportBackup.mutate(exportDir.trim())}
          >
            {t("databasebackup.exportbutton")}
          </Button>
        </Group>
      </Stack>
    </SettingsCard>
  );
}
