import type { AccessInfo } from "@librephotos/api-client";
import { Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Panel } from "../common/surfaces/Panel";
import { LibraryWatchSetting } from "./LibraryWatchSetting";

type Watch = NonNullable<AccessInfo["watch"]>;

export function PhoneSyncGuide({ watch }: Readonly<{ watch: Watch }>) {
  const { t } = useTranslation();
  const status = (mode: Watch["mode"]) => t(`phoneSync.${mode}` as const);
  const folders = watch.folders.map((mode, index) => ({ mode, label: t("phoneSync.folder", { index: index + 1 }) }));
  return (
    <Panel>
      <Stack gap="xs">
        <Text fw={600}>{t("phoneSync.title")}</Text>
        <Text size="sm" c="dimmed">
          {t("phoneSync.intro")}
        </Text>
        <LibraryWatchSetting />
        <Text size="sm" fw={500}>
          {watch.enabled ? t("phoneSync.enabled") : t("phoneSync.disabled")}
        </Text>
        {watch.enabled && watch.mode !== "live" && (
          <Text size="sm" role="status" c="orange">
            {status(watch.mode)}
          </Text>
        )}
        {!watch.folders.length && <Text size="sm">{t("phoneSync.empty")}</Text>}
        {folders.map(({ mode, label }) => (
          <Group key={label} gap="xs">
            <Text size="sm">{label}</Text>
            <Text size="sm" c={mode === "live" ? "green" : "dimmed"}>
              {status(mode)}
            </Text>
          </Group>
        ))}
        <Text size="sm">{t("phoneSync.setup")}</Text>
        <Text size="sm">{t("phoneSync.vivo")}</Text>
        <Text size="sm">{t("phoneSync.iphone")}</Text>
        <Text size="sm">{t("phoneSync.finish")}</Text>
      </Stack>
    </Panel>
  );
}
