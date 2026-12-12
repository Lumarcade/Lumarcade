/**
 * 访问方式卡（1.6.0.63）。
 *
 * 手机上该输哪个地址，取决于它在哪：在家是局域网地址，在外面是隧道地址（Tailscale/WireGuard 的
 * 100.64.0.0/10）。这张卡把两者列出来（可复制），并说明当前这次访问是 HTTP 还是 HTTPS。
 */
import { Badge, Code, CopyButton, Group, Stack, Text, Tooltip } from "@mantine/core";
import { IconCheck, IconCopy, IconWorldWww } from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { useAccessInfoQuery } from "../../api_client/admin/hooks";
import { GuideLink } from "../common/GuideLink";
import { SettingsCard } from "./SettingsCard";

/** One address with a copy button: the thing a phone needs. */
function AddressRow({ url }: Readonly<{ url: string }>) {
  const { t } = useTranslation();
  return (
    <Group gap="xs" wrap="nowrap">
      <Code>{url}</Code>
      <CopyButton value={url}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? t("settings.accesscopied") : t("settings.accesscopy")}>
            <Badge
              component="button"
              onClick={copy}
              variant="light"
              color={copied ? "green" : "gray"}
              leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            >
              {copied ? t("settings.accesscopied") : t("settings.accesscopy")}
            </Badge>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}

export function AccessCard() {
  const { t } = useTranslation();
  const { data } = useAccessInfoQuery();
  if (!data) return null;
  return (
    <SettingsCard>
      <Stack gap="xs">
        <Group gap="xs">
          <IconWorldWww size={18} />
          <Text fw={600}>{t("settings.access")}</Text>
          <Badge variant="light" color={data.is_secure ? "green" : "orange"}>
            {data.is_secure ? t("settings.accesshttps") : t("settings.accesshttp")}
          </Badge>
          <GuideLink anchor="phone" />
        </Group>
        <Text size="sm" c="dimmed">
          {data.is_secure ? t("settings.accesshttpsnote") : t("settings.accesshttpnote")}
        </Text>
        <Text size="sm">{t("settings.accesslan")}</Text>
        {data.lan_urls.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("settings.accessnolan")}
          </Text>
        ) : (
          data.lan_urls.map(url => <AddressRow key={url} url={url} />)
        )}
        {data.tunnel_urls.length > 0 && (
          <>
            <Text size="sm">{t("settings.accesstunnel")}</Text>
            {data.tunnel_urls.map(url => (
              <AddressRow key={url} url={url} />
            ))}
          </>
        )}
        <Text size="xs" c="dimmed">
          {t("settings.accesscurrent", { host: data.host })}
        </Text>
      </Stack>
    </SettingsCard>
  );
}
