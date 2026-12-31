import { Alert, Badge, Group, Stack, Switch, Text, Title } from "@mantine/core";
import { IconShieldCheck } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useReviewSettingsQuery, useUpdateReviewSettingsMutation } from "../../api_client/review";
import { notification } from "../../service/notifications";
import { isPrivateDoor } from "../../util/privateDoor";
import { SettingsCard } from "./SettingsCard";

export function ContentReviewSettingsCard() {
  const { t } = useTranslation();
  const { data } = useReviewSettingsQuery();
  const update = useUpdateReviewSettingsMutation();

  if (isPrivateDoor() || !data) {
    return null;
  }

  const handlePatch = (patch: { nsfw_auto_vault_enabled?: boolean; auto_detect_enabled?: boolean }) => {
    update.mutate(patch, {
      onError: () => {
        notification.requestFailed(t("contentReview.settings.title"), t("contentReview.actionError"));
      },
    });
  };

  return (
    <SettingsCard data-testid="content-review-settings-card">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconShieldCheck size={18} />
            <Title order={4}>{t("contentReview.settings.title")}</Title>
          </Group>
          <Group gap="xs">
            <Badge size="sm" variant="light" color={data.aigc_model_installed ? "green" : "gray"}>
              {data.aigc_model_installed
                ? t("contentReview.settings.aigcReady")
                : t("contentReview.settings.aigcMetaOnly")}
            </Badge>
            <Badge size="sm" variant="light" color={data.nsfw_model_installed ? "green" : "gray"}>
              {data.nsfw_model_installed
                ? t("contentReview.settings.nsfwReady")
                : t("contentReview.settings.nsfwMissing")}
            </Badge>
          </Group>
        </Group>

        <Text size="sm" c="dimmed">
          {t("contentReview.settings.desc")}
        </Text>

        <Switch
          label={t("contentReview.settings.autoDetectLabel")}
          description={t("contentReview.settings.autoDetectDesc")}
          checked={data.auto_detect_enabled}
          disabled={update.isPending}
          onChange={e => handlePatch({ auto_detect_enabled: e.currentTarget.checked })}
        />

        <Switch
          label={t("contentReview.settings.autoVaultLabel")}
          description={t("contentReview.settings.autoVaultDesc")}
          checked={data.nsfw_auto_vault_enabled}
          disabled={update.isPending}
          onChange={e => handlePatch({ nsfw_auto_vault_enabled: e.currentTarget.checked })}
        />

        {data.nsfw_auto_vault_enabled && (
          <Alert color="orange" variant="light">
            {t("contentReview.settings.autoVaultWarning")}
          </Alert>
        )}
      </Stack>
    </SettingsCard>
  );
}
