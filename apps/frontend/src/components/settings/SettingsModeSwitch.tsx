import { Group, SegmentedControl, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { SettingsCard } from "./SettingsCard";
import type { SettingsMode } from "./useSettingsMode";

type Props = Readonly<{
  mode: SettingsMode;
  onChange: (mode: SettingsMode) => void;
}>;

/** Top-of-page toggle between beginner-friendly simple mode and full mode. */
export function SettingsModeSwitch({ mode, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <SettingsCard>
      <Group justify="space-between" align="center" gap="md" wrap="wrap">
        <Stack gap={2} flex="1 1 240px">
          <Text fw={600} size="sm">
            {t("settingsMode.title")}
          </Text>
          <Text size="xs" c="dimmed">
            {t("settingsMode.hint")}
          </Text>
        </Stack>
        <SegmentedControl
          size="xs"
          value={mode}
          onChange={value => onChange(value === "full" ? "full" : "simple")}
          data={[
            { value: "simple", label: t("settingsMode.simple") },
            { value: "full", label: t("settingsMode.full") },
          ]}
        />
      </Group>
    </SettingsCard>
  );
}
