import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { IconExternalLink, IconLock } from "@tabler/icons-react";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useVaultStatusQuery } from "../../api_client/vault/hooks";
import { privateAlbumUrl } from "../../util/privateDoor";
import { VaultChangePassphrase, VaultUnlockPanel } from "../vault/VaultUnlockPanel";
import { SettingsCard } from "./SettingsCard";

export function PrivateSpaceSettingsCard() {
  const { t } = useTranslation();
  const [grant, setGrant] = useState("");
  const [editing, setEditing] = useState(false);
  const status = useVaultStatusQuery(grant, true);
  const doorUrl = privateAlbumUrl();
  const hasPassphrase = status.data?.has_passphrase ?? false;

  return (
    <SettingsCard id="private-space">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <Stack gap={4}>
            <Title order={4}>{t("sidemenu.privatespace")}</Title>
            <Text size="sm" c="dimmed">
              {t("vault.settingsDescription")}
            </Text>
          </Stack>
          {doorUrl && hasPassphrase && (
            <Button
              size="xs"
              variant="light"
              rightSection={<IconExternalLink size={14} />}
              onClick={() => window.open(doorUrl, "_blank", "noopener")}
            >
              {t("vault.openPrivateSpace")}
            </Button>
          )}
        </Group>

        {!status.isLoading && !hasPassphrase ? (
          <VaultUnlockPanel
            hasPassphrase={false}
            onUnlocked={() => {
              void status.refetch();
            }}
          />
        ) : !editing ? (
          <Group>
            <Button
              variant="default"
              leftSection={<IconLock size={16} />}
              onClick={() => setEditing(true)}
            >
              {t("vault.manageSecurity")}
            </Button>
          </Group>
        ) : !grant ? (
          <Stack gap="sm">
            <VaultUnlockPanel
              hasPassphrase
              gestureEnabled={status.data?.gesture_enabled ?? false}
              defaultUnlockMethod={status.data?.default_unlock_method ?? "passphrase"}
              onUnlocked={token => setGrant(token)}
            />
            <Group justify="flex-end">
              <Button variant="subtle" color="gray" size="xs" onClick={() => setEditing(false)}>
                {t("cancel")}
              </Button>
            </Group>
          </Stack>
        ) : (
          <Stack gap="sm">
            <VaultChangePassphrase grant={grant} onChanged={() => {}} />
            <Group justify="flex-end">
              <Button
                variant="subtle"
                color="gray"
                size="xs"
                onClick={() => {
                  setEditing(false);
                  setGrant("");
                }}
              >
                {t("close")}
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>
    </SettingsCard>
  );
}
