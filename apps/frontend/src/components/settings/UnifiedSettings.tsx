import { Stack, Tabs, Text } from "@mantine/core";
import {
  IconAdjustments,
  IconBook,
  IconDeviceMobile,
  IconListDetails,
  IconLock,
  IconSettings,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useAccessToken } from "../../api_client/auth";
import { useFetchUserSelfDetailsQuery } from "../../api_client/user/hooks";
import { JobList } from "../job/JobList";
import { PageHeader } from "../PageHeader";
import { SettingsPageFrame } from "../SettingsPageFrame";
import { AccessCard } from "./AccessCard";
import { AccessLimitSetting } from "./AccessLimitSetting";
import { AdminPage } from "./AdminPage";
import { ContentReviewSettingsCard } from "./ContentReviewSettingsCard";
import { FaceQuickActionsCard } from "./FaceQuickActionsCard";
import { Library } from "./Library";
import { MovieLibrarySettingsCard } from "./MovieLibrarySettingsCard";
import { OptionalComponentsCard } from "./OptionalComponentsCard";
import { PrivacyVeilSettingsCard } from "./PrivacyVeilSettingsCard";
import { PrivateSpaceSettingsCard } from "./PrivateSpaceSettingsCard";
import { Settings } from "./Settings";
import { SettingsModeSwitch } from "./SettingsModeSwitch";
import { useSettingsMode } from "./useSettingsMode";

export const UNIFIED_SECTIONS = ["general", "access", "private-space", "library", "tasks", "system"] as const;
export type UnifiedSettingsSection = (typeof UNIFIED_SECTIONS)[number];

type Props = Readonly<{
  section?: UnifiedSettingsSection;
  onSectionChange?: (next: UnifiedSettingsSection) => void;
}>;

export function UnifiedSettings({ section = "general", onSectionChange }: Props) {
  const { t } = useTranslation();
  const { data: auth } = useAccessToken();
  const { data: userSelfDetails } = useFetchUserSelfDetailsQuery(auth?.access?.user_id.toString() ?? "");
  const isAdmin = Boolean(userSelfDetails?.is_superuser || auth?.access?.is_admin);
  const { mode, setMode } = useSettingsMode();

  const activeTab: UnifiedSettingsSection = section === "system" && !isAdmin ? "general" : section;

  return (
    <SettingsPageFrame header={<PageHeader title={t("unifiedSettings.title")} />}>
      <Stack gap="md">
        <SettingsModeSwitch mode={mode} onChange={setMode} />

        <Tabs
          value={activeTab}
          onChange={val => {
            const matched = UNIFIED_SECTIONS.find(s => s === val);
            if (matched) onSectionChange?.(matched);
          }}
        >
          <Tabs.List mb="md" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
            <Tabs.Tab value="general" leftSection={<IconSettings size={16} />}>
              {t("unifiedSettings.group.general")}
            </Tabs.Tab>
            <Tabs.Tab value="access" leftSection={<IconDeviceMobile size={16} />}>
              {t("unifiedSettings.group.access")}
            </Tabs.Tab>
            <Tabs.Tab value="private-space" leftSection={<IconLock size={16} />}>
              {t("unifiedSettings.group.privateSpace")}
            </Tabs.Tab>
            <Tabs.Tab value="library" leftSection={<IconBook size={16} />}>
              {t("unifiedSettings.group.library")}
            </Tabs.Tab>
            <Tabs.Tab value="tasks" leftSection={<IconListDetails size={16} />}>
              {t("unifiedSettings.group.tasks")}
            </Tabs.Tab>
            {isAdmin && (
              <Tabs.Tab value="system" leftSection={<IconAdjustments size={16} />} data-testid="settings-tab-system">
                {t("unifiedSettings.group.system")}
              </Tabs.Tab>
            )}
          </Tabs.List>

          <Tabs.Panel value="general">
            <Stack gap="md">
              <PrivacyVeilSettingsCard />
              <Settings embedded />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="access">
            <Stack gap="md">
              {isAdmin && <AccessCard />}
              {isAdmin && <AccessLimitSetting />}
              {!isAdmin && (
                <Text size="sm" c="dimmed">
                  {t("adminarea.unauthorizeddescription")}
                </Text>
              )}
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="private-space">
            <PrivateSpaceSettingsCard />
          </Tabs.Panel>

          <Tabs.Panel value="library">
            <Stack gap="md">
              <FaceQuickActionsCard isAdmin={isAdmin} onOpenSection={onSectionChange} />
              <ContentReviewSettingsCard />
              <MovieLibrarySettingsCard />
              <Library embedded />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="tasks">
            <Stack gap="md">
              <Text size="sm" c="dimmed">
                {t("unifiedSettings.tasksDesc")}
              </Text>
              <JobList variant="mine" />
            </Stack>
          </Tabs.Panel>

          {isAdmin && (
            <Tabs.Panel value="system">
              <Stack gap="md">
                <OptionalComponentsCard />
                <AdminPage embedded />
              </Stack>
            </Tabs.Panel>
          )}
        </Tabs>
      </Stack>
    </SettingsPageFrame>
  );
}
