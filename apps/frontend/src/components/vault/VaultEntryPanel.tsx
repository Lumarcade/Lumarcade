import { Badge, Button, Stack, Text, Title } from "@mantine/core";
import { IconArrowRight as EnterIcon, IconLock as Lock, IconLockOpen as LockOpen } from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import classes from "./VaultEntryPanel.module.css";
import { VaultUnlockPanel } from "./VaultUnlockPanel";

type Props = Readonly<{
  hasPassphrase: boolean;
  gestureEnabled?: boolean;
  defaultUnlockMethod?: "passphrase" | "gesture";
  unlocked: boolean;
  /** Minutes left on the grant, when it is open. */
  minutesLeft: number;
  onEnter: () => void;
  onLock?: () => void;
  onUnlocked: (grant: string) => void;
}>;

/**
 * The door into the private space: a centered frosted-glass vault card with a glowing medallion.
 * Offers one-click Enter while the 3-minute grant is live, or passphrase/gesture unlock / first-time setup.
 */
export function VaultEntryPanel({
  hasPassphrase,
  gestureEnabled = false,
  defaultUnlockMethod = "passphrase",
  unlocked,
  minutesLeft,
  onEnter,
  onLock,
  onUnlocked,
}: Props) {
  const { t } = useTranslation();

  if (!hasPassphrase) {
    return (
      <div className={classes.stage}>
        <div className={classes.card}>
          <Stack gap="md">
            <div className={classes.medallion} aria-hidden>
              <Lock size={30} stroke={1.7} />
            </div>
            <Stack gap={4} className={classes.header}>
              <Title order={3}>{t("vault.title")}</Title>
            </Stack>
            <VaultUnlockPanel hasPassphrase={false} onUnlocked={onUnlocked} />
          </Stack>
        </div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className={classes.stage}>
        <div className={classes.card}>
          <Stack gap="md">
            <div className={classes.medallion} aria-hidden>
              <Lock size={30} stroke={1.7} />
            </div>
            <Stack gap={4} className={classes.header}>
              <Title order={3}>{t("vault.title")}</Title>
              <Text size="sm" c="dimmed">
                {t("vault.enterExpired")}
              </Text>
            </Stack>
            <VaultUnlockPanel
              hasPassphrase
              gestureEnabled={gestureEnabled}
              defaultUnlockMethod={defaultUnlockMethod}
              onUnlocked={onUnlocked}
            />
          </Stack>
        </div>
      </div>
    );
  }

  return (
    <div className={classes.stage}>
      <div className={classes.card}>
        <Stack gap="md" align="center">
          <div className={`${classes.medallion} ${classes.medallionUnlocked}`} aria-hidden>
            <LockOpen size={34} stroke={1.7} />
          </div>
          <Stack gap={6} className={classes.header}>
            <Title order={3}>{t("vault.title")}</Title>
            <Text size="sm" c="dimmed">
              {t("vault.enterHint")}
            </Text>
          </Stack>
          <Button size="md" radius="xl" fullWidth rightSection={<EnterIcon size={18} />} onClick={onEnter}>
            {t("vault.enterButton")}
          </Button>
          <Badge variant="light" color="green" size="sm">
            {t("vault.sessionLeft", { minutes: minutesLeft })}
          </Badge>
          {onLock ? (
            <Button variant="subtle" color="gray" size="compact-sm" onClick={onLock}>
              {t("vault.lock")}
            </Button>
          ) : null}
        </Stack>
      </div>
    </div>
  );
}
