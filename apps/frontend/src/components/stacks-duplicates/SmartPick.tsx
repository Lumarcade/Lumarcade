import { Alert, Badge, Button, Group, Image, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useSmartPick } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { isPrivateDoor } from "../../util/privateDoor";

type Props = {
  kind: "duplicate" | "burst";
  group: string;
  photos: { id: string; image_hash: string }[];
  onClose: () => void;
  onPreview: (id: string) => void;
};

export function SmartPick({ kind, group, photos, onClose, onPreview }: Props) {
  const { t } = useTranslation();
  const { data, keep } = useSmartPick(kind, group, !isPrivateDoor(), onClose);
  if (!data || isPrivateDoor()) return null;
  const best = photos.find(photo => photo.id === data.best);
  const shown = new Set(photos.map(photo => photo.id));
  if (!best || !data.members.every(id => shown.has(id))) return null;
  return (
    <Stack gap={4}>
      <Group gap="xs">
        <button type="button" aria-label={t("smartPick.best")} onClick={() => onPreview(best.id)}>
          <Image src={mediaUrl.bigThumbnail(best.image_hash)} w={64} h={64} alt="" />
        </button>
        <Stack gap={2} flex="1 1 140px">
          <Badge color="green">{t("smartPick.best")}</Badge>
          <Text size="sm">{data.reasons.map(key => t(`smartPick.${key}`)).join(" · ")}</Text>
          {!data.enhanced && (
            <Text size="xs" c="dimmed">
              {t("smartPick.hint")}
            </Text>
          )}
        </Stack>
        <Stack gap={2}>
          <Button size="xs" loading={keep.isPending} onClick={() => keep.mutate(data)}>
            {t("smartPick.keep")}
          </Button>
          <Text size="xs" c="dimmed">
            {t("smartPick.restore")}
          </Text>
        </Stack>
      </Group>
      {keep.isError && <Alert color="red">{t("smartPick.failed")}</Alert>}
    </Stack>
  );
}
