import { Button, Collapse, Group, Stack, Text, Title } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SettingsCard } from "./SettingsCard";

type Props = Readonly<{
  isFull?: boolean;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  title?: string;
  description?: string;
  /** Optional hash IDs contained inside this group so direct anchor links auto-expand it. */
  sectionIds?: readonly string[];
  children: ReactNode;
}>;

/**
 * Collapsible container for low-frequency / low-level ops parameters at the bottom of a settings section.
 */
export function AdvancedSettingsGroup({
  isFull = false,
  defaultOpen = false,
  forceOpen = false,
  title,
  description,
  sectionIds,
  children,
}: Props) {
  const { t } = useTranslation();
  const [manualOpen, { open: openManual, toggle: toggleManual }] = useDisclosure(defaultOpen);

  useEffect(() => {
    if (forceOpen) {
      openManual();
    }
  }, [forceOpen, openManual]);

  useEffect(() => {
    if (!sectionIds?.length || typeof window === "undefined") return;
    const hash = window.location.hash.replace(/^#/, "");
    if (hash && sectionIds.includes(hash)) {
      openManual();
    }
  }, [openManual, sectionIds]);

  const opened = isFull || manualOpen;

  return (
    <Stack gap="sm">
      <SettingsCard>
        <Group justify="space-between" align="center" gap="md" wrap="wrap">
          <Stack gap={2} flex="1 1 260px">
            <Title order={4}>{title ?? t("unifiedSettings.opsDrawer.title")}</Title>
            <Text size="sm" c="dimmed">
              {description ?? t("unifiedSettings.opsDrawer.desc")}
            </Text>
          </Stack>
          {!isFull && (
            <Button
              variant="light"
              size="xs"
              aria-expanded={opened}
              rightSection={opened ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
              onClick={toggleManual}
            >
              {opened ? t("settingsMode.hideAdvanced") : t("settingsMode.showAdvanced")}
            </Button>
          )}
        </Group>
      </SettingsCard>
      <Collapse expanded={opened}>
        <Stack gap="md">{children}</Stack>
      </Collapse>
    </Stack>
  );
}
