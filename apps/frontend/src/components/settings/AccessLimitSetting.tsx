/**
 * 纯本地保护与可选远程访问入口（1.6.0.84 + 1.8.0 双端口隔离）。
 *
 * 默认纯本地模式（access_local_only = true）：零公网暴露，仅允许本机与家庭局域网（及可选私有隧道）访问。
 * 当用户需要外出访问时，可展开可选远程访问引导（Tailscale / Cloudflare Tunnel），并明确约束：
 * 仅放行 8000 主图库端口，8001 私密空间端口严格留在局域网内。
 */
import { Alert, Badge, Button, Code, Collapse, Group, List, Stack, Switch, Tabs, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronDown, IconChevronUp, IconShieldLock } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useGetSettingsQuery } from "../../api_client/settings/hooks";
import { SettingsCard } from "./SettingsCard";
import { useSaveSiteSettings } from "./useSaveSiteSettings";

export function AccessLimitSetting() {
  const { t } = useTranslation();
  const { data: settings } = useGetSettingsQuery();
  const save = useSaveSiteSettings();
  const [guideOpened, { toggle: toggleGuide }] = useDisclosure(false);

  if (!settings) return null;

  const localOnly = settings.access_local_only === true;

  return (
    <SettingsCard>
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconShieldLock size={18} />
            <Text fw={600}>{t("accesslimit.title")}</Text>
          </Group>
          <Badge variant="light" color={localOnly ? "green" : "orange"}>
            {localOnly ? t("remoteAccess.badgeLocal") : t("remoteAccess.badgeRemote")}
          </Badge>
        </Group>

        <Text size="sm" c="dimmed">
          {t("accesslimit.description")}
        </Text>

        <Switch
          label={t("accesslimit.switch")}
          checked={localOnly}
          onChange={event => save({ access_local_only: event.currentTarget.checked })}
        />

        <Text size="xs" c="dimmed">
          {t("accesslimit.note")}
        </Text>

        <Group justify="space-between" align="center" wrap="wrap">
          <Text size="sm" fw={500}>
            {t("remoteAccess.optionalTitle")}
          </Text>
          <Button
            variant="light"
            size="xs"
            rightSection={guideOpened ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            onClick={toggleGuide}
          >
            {guideOpened ? t("remoteAccess.hideGuide") : t("remoteAccess.showGuide")}
          </Button>
        </Group>

        <Collapse expanded={guideOpened}>
          <Stack gap="sm" pt="xs">
            <Alert color="orange" variant="light" title={t("remoteAccess.isolationTitle")}>
              <Stack gap={4}>
                <Text size="xs">{t("remoteAccess.isolationBody")}</Text>
                <Text size="xs" fw={500}>
                  {t("remoteAccess.accountSecurity")}
                </Text>
              </Stack>
            </Alert>

            <Tabs defaultValue="tailscale" variant="outline">
              <Tabs.List>
                <Tabs.Tab value="tailscale">{t("remoteAccess.tailscaleTab")}</Tabs.Tab>
                <Tabs.Tab value="cloudflare">{t("remoteAccess.cloudflareTab")}</Tabs.Tab>
              </Tabs.List>

              <Tabs.Panel value="tailscale" pt="xs">
                <List size="xs" spacing={4} type="ordered">
                  <List.Item>{t("remoteAccess.tailscaleStep1")}</List.Item>
                  <List.Item>{t("remoteAccess.tailscaleStep2")}</List.Item>
                  <List.Item>{t("remoteAccess.tailscaleStep3")}</List.Item>
                </List>
              </Tabs.Panel>

              <Tabs.Panel value="cloudflare" pt="xs">
                <Stack gap="xs">
                  <List size="xs" spacing={4} type="ordered">
                    <List.Item>{t("remoteAccess.cfStep1")}</List.Item>
                    <List.Item>
                      {t("remoteAccess.cfStep2")} <Code>http://127.0.0.1:8000</Code>
                    </List.Item>
                    <List.Item>{t("remoteAccess.cfStep3")}</List.Item>
                  </List>
                </Stack>
              </Tabs.Panel>
            </Tabs>
          </Stack>
        </Collapse>
      </Stack>
    </SettingsCard>
  );
}
