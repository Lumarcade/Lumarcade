import { Badge, Button, Group, Stack, Text, Title } from "@mantine/core";
import { IconDownload, IconPlugConnected, IconPuzzle, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useOptionalComponentsQuery,
  useRemoveOptionalComponentMutation,
  type OptionalComponentInfo,
} from "../../api_client/admin/hooks/useOptionalComponents";
import { Panel } from "../common/surfaces/Panel";
import { OptionalComponentModal } from "./OptionalComponentModal";
import { SettingsCard } from "./SettingsCard";

const STATUS_COLOR: Record<OptionalComponentInfo["status"], string> = {
  not_installed: "gray",
  downloading: "brand",
  verifying: "brand",
  installed: "green",
  error: "red",
  cancelled: "orange",
};

export function OptionalComponentsCard() {
  const { t } = useTranslation();
  const { data: components } = useOptionalComponentsQuery();
  const remove = useRemoveOptionalComponentMutation();
  const [activeId, setActiveId] = useState<string | null>(null);

  if (!components || components.length === 0) return null;

  const activeComponent = components.find(c => c.id === activeId) ?? null;

  return (
    <SettingsCard>
      <Stack gap="sm">
        <Group gap="xs">
          <IconPuzzle size={18} />
          <Title order={4}>{t("optionalComponents.title")}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t("optionalComponents.desc")}
        </Text>

        <Stack gap="xs">
          {components.map(comp => (
            <Panel key={comp.id} p="sm">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Stack gap={2} flex="1 1 240px">
                  <Group gap="xs">
                    <Text fw={600} size="sm">
                      {comp.id === "portrait_landmarks" ? t("smartPick.component") : comp.name}
                    </Text>
                    <Badge size="sm" variant="light" color={STATUS_COLOR[comp.status]}>
                      {t(`optionalComponents.status.${comp.status}`)}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {comp.id === "portrait_landmarks"
                      ? t(comp.status === "installed" ? "smartPick.active" : "smartPick.hint")
                      : comp.description}
                  </Text>
                </Stack>
                <Group gap="xs">
                  {comp.status === "installed" ? (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      loading={remove.isPending}
                      onClick={() => remove.mutate(comp.id)}
                    >
                      {t("optionalComponents.remove")}
                    </Button>
                  ) : (
                    <Button
                      size="compact-xs"
                      variant="light"
                      leftSection={
                        comp.kind === "service" ? <IconPlugConnected size={14} /> : <IconDownload size={14} />
                      }
                      onClick={() => setActiveId(comp.id)}
                    >
                      {comp.kind === "service"
                        ? t("optionalComponents.checkLocal")
                        : t("optionalComponents.startDownload")}
                    </Button>
                  )}
                </Group>
              </Group>
            </Panel>
          ))}
        </Stack>
      </Stack>

      <OptionalComponentModal
        opened={activeId !== null}
        onClose={() => setActiveId(null)}
        component={activeComponent}
      />
    </SettingsCard>
  );
}
