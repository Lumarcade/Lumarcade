import { Group, SegmentedControl, Stack, Text, Title } from "@mantine/core";
import { IconEyeOff } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useOptionalPrivacyVeil, type BossHotkey, type DisguiseMode } from "../privacy/PrivacyVeilContext";
import { SettingsCard } from "./SettingsCard";

export function PrivacyVeilSettingsCard() {
  const { t } = useTranslation();
  const veil = useOptionalPrivacyVeil();
  if (!veil) return null;

  return (
    <SettingsCard>
      <Stack gap="sm">
        <Group gap="xs">
          <IconEyeOff size={18} />
          <Title order={4}>{t("privacyVeil.settingsTitle")}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t("privacyVeil.settingsDesc")}
        </Text>
        <Group gap="lg" wrap="wrap">
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t("privacyVeil.disguiseLabel")}
            </Text>
            <SegmentedControl
              size="xs"
              value={veil.config.disguise}
              onChange={value => veil.setConfig({ disguise: value as DisguiseMode })}
              data={[
                { value: "clock", label: t("privacyVeil.clockMode") },
                { value: "notes", label: t("privacyVeil.notesMode") },
              ]}
            />
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t("privacyVeil.hotkeyLabel")}
            </Text>
            <SegmentedControl
              size="xs"
              value={veil.config.hotkey}
              onChange={value => veil.setConfig({ hotkey: value as BossHotkey })}
              data={[
                { value: "double_esc", label: t("privacyVeil.hotkeyDoubleEsc") },
                { value: "alt_b", label: t("privacyVeil.hotkeyAltB") },
                { value: "ctrl_shift_h", label: t("privacyVeil.hotkeyCtrlShiftH") },
              ]}
            />
          </Stack>
        </Group>
      </Stack>
    </SettingsCard>
  );
}
