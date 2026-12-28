/**
 * 访问方式卡（1.6.0.63 + 局域网扫码直达）。
 *
 * 手机上该输哪个地址，取决于它在哪：在家是局域网地址，在外面是隧道地址（Tailscale/WireGuard 的
 * 100.64.0.0/10）。这张卡把两者列出来（可复制），并在局域网地址旁直接生成二维码，手机扫一扫即可打开。
 */
import { Badge, Button, Code, CopyButton, Divider, Group, Stack, Text, Tooltip } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconCheck, IconCopy, IconDownload, IconQrcode, IconWorldWww } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccessInfoQuery } from "../../api_client/admin/hooks";
import { useOptionalComponentsQuery } from "../../api_client/admin/hooks/useOptionalComponents";
import { isPrivateDoor, privateAlbumPort } from "../../util/privateDoor";
import { GuideLink } from "../common/GuideLink";
import { Panel } from "../common/surfaces/Panel";
import { QrCode } from "../sharing/QrCode";
import { qrSquares } from "../sharing/qrMatrix";
import { OptionalComponentModal } from "./OptionalComponentModal";
import { PhoneSyncGuide } from "./PhoneSyncGuide";
import { SettingsCard } from "./SettingsCard";

const LAN_QR_SIZE = 160;

/** One address with a copy button and optional QR selector. */
function AddressRow({
  url,
  selected = false,
  onSelectQr,
}: Readonly<{ url: string; selected?: boolean; onSelectQr?: () => void }>) {
  const { t } = useTranslation();
  return (
    <Group gap="xs" wrap="wrap">
      <Code>{url}</Code>
      <CopyButton value={url}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? t("settings.accesscopied") : t("settings.accesscopy")}>
            <Badge
              component="button"
              type="button"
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
      {onSelectQr && (
        <Button
          size="compact-xs"
          variant={selected ? "light" : "subtle"}
          leftSection={<IconQrcode size={12} />}
          onClick={onSelectQr}
        >
          {t("settings.accessqrselect")}
        </Button>
      )}
    </Group>
  );
}

export function AccessCard() {
  const { t } = useTranslation();
  const { data } = useAccessInfoQuery();
  const { data: components } = useOptionalComponentsQuery();
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);
  const [tunnelModalOpen, tunnel] = useDisclosure(false);

  const cloudflared = components?.find(c => c.id === "cloudflared") ?? null;

  const lanUrls = data?.lan_urls ?? [];
  const activeLanUrl = selectedUrl && lanUrls.includes(selectedUrl) ? selectedUrl : (lanUrls[0] ?? null);
  const safeLanOrigin = useMemo(() => {
    if (!activeLanUrl || isPrivateDoor()) return null;
    try {
      const base = new URL(activeLanUrl);
      if (
        !["http:", "https:"].includes(base.protocol) ||
        base.port === "8001" ||
        Number(base.port) === privateAlbumPort() ||
        base.username ||
        base.password
      ) {
        return null;
      }
      return base.origin;
    } catch {
      return null;
    }
  }, [activeLanUrl]);
  const squares = useMemo(() => (safeLanOrigin ? qrSquares(safeLanOrigin) : null), [safeLanOrigin]);

  const uploadUrl = useMemo(() => (safeLanOrigin ? `${safeLanOrigin}/upload/backup` : null), [safeLanOrigin]);
  const uploadQr = useMemo(() => (uploadUrl ? qrSquares(uploadUrl) : null), [uploadUrl]);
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
        <Group align="flex-start" justify="space-between" gap="lg" wrap="wrap">
          <Stack gap="xs" flex="1 1 280px">
            <Text size="sm" fw={500}>
              {t("settings.accesslan")}
            </Text>
            {lanUrls.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("settings.accessnolan")}
              </Text>
            ) : (
              lanUrls.map(url => (
                <AddressRow
                  key={url}
                  url={url}
                  selected={url === activeLanUrl}
                  onSelectQr={lanUrls.length > 1 ? () => setSelectedUrl(url) : undefined}
                />
              ))
            )}
            {data.tunnel_urls.length > 0 && (
              <>
                <Text size="sm" fw={500} mt="xs">
                  {t("settings.accesstunnel")}
                </Text>
                {data.tunnel_urls.map(url => (
                  <AddressRow key={url} url={url} />
                ))}
              </>
            )}
            <Text size="xs" c="dimmed">
              {t("settings.accesscurrent", { host: data.host })}
            </Text>
          </Stack>

          {squares && activeLanUrl && (
            <Panel>
              <Stack gap={6} align="center">
                <QrCode
                  squares={squares}
                  label={t("settings.accessqrlabel")}
                  size={squares.side * Math.max(2, Math.floor(LAN_QR_SIZE / squares.side))}
                />
                <Text size="xs" c="dimmed" ta="center" maw={180}>
                  {t("settings.accessqrhint")}
                </Text>
              </Stack>
            </Panel>
          )}
        </Group>

        {uploadUrl && uploadQr && (
          <Panel>
            <Stack align="center" gap="xs">
              <Text fw={600}>{t("wave.qr")}</Text>
              <QrCode squares={uploadQr} label={t("wave.qr")} size={uploadQr.side * 4} />
              <Text size="sm" ta="center">
                {t("wave.hint")}
              </Text>
              <AddressRow url={uploadUrl} />
            </Stack>
          </Panel>
        )}
        {data.watch && !isPrivateDoor() && <PhoneSyncGuide watch={data.watch} />}
        {cloudflared && (
          <>
            <Divider my={4} />
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Stack gap={2} flex="1 1 240px">
                <Group gap="xs">
                  <Text size="sm" fw={500}>
                    {t("optionalComponents.tunnelTitle")}
                  </Text>
                  <Badge size="sm" variant="light" color={cloudflared.status === "installed" ? "green" : "gray"}>
                    {t(`optionalComponents.status.${cloudflared.status}`)}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed">
                  {t("optionalComponents.tunnelDesc")}
                </Text>
              </Stack>
              {cloudflared.status !== "installed" && (
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconDownload size={14} />}
                  onClick={tunnel.open}
                  data-testid="enable-tunnel-btn"
                >
                  {t("optionalComponents.enableTunnel")}
                </Button>
              )}
            </Group>
            <OptionalComponentModal opened={tunnelModalOpen} onClose={tunnel.close} component={cloudflared} />
          </>
        )}
      </Stack>
    </SettingsCard>
  );
}
