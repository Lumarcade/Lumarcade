import { ActionIcon, Badge, Group, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import {
  IconActivity,
  IconBook,
  IconDeviceMobile,
  IconLock,
  IconSearch,
  IconSettings,
  IconSparkles,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccessToken } from "../../api_client/auth";
import { useFetchUserSelfDetailsQuery } from "../../api_client/user/hooks";
import { OtherDevicesCard } from "../devices/OtherDevicesCard";
import { ErrorReportingCard } from "../errorReports/ErrorReportingCard";
import { JobList } from "../job/JobList";
import { PageHeader } from "../PageHeader";
import { SettingsPageFrame } from "../SettingsPageFrame";
import { AccessCard } from "./AccessCard";
import { AccessLimitSetting } from "./AccessLimitSetting";
import { AdminUserTable } from "./AdminUserTable";
import { AdvancedSettingsGroup } from "./AdvancedSettingsGroup";
import { AIRestoreCard } from "./AIRestoreCard";
import { ContentReviewSettingsCard } from "./ContentReviewSettingsCard";
import { DatabaseBackupCard } from "./DatabaseBackupCard";
import { DiagnosticsCard } from "./DiagnosticsCard";
import { EmailSettings } from "./EmailSettings";
import { FaceQuickActionsCard } from "./FaceQuickActionsCard";
import { FeaturesCard } from "./FeaturesCard";
import { IdleRecognitionControlCard } from "./IdleRecognitionControlCard";
import { IdleScheduleCard } from "./IdleScheduleCard";
import { Library } from "./Library";
import { MovieLibrarySettingsCard } from "./MovieLibrarySettingsCard";
import { OptionalComponentsCard } from "./OptionalComponentsCard";
import { PrivacyVeilSettingsCard } from "./PrivacyVeilSettingsCard";
import { PrivateSpaceSettingsCard } from "./PrivateSpaceSettingsCard";
import { PublicGallerySetting } from "./PublicGallerySetting";
import { ServerLogsCard } from "./ServerLogsCard";
import { ServiceList } from "./ServiceList";
import { Settings } from "./Settings";
import {
  filterSettingsSearch,
  resolveUnifiedSection,
  UNIFIED_SECTIONS,
  type SettingsSearchEntry,
  type UnifiedSettingsSection,
  type UnifiedSettingsSectionInput,
} from "./settingsSearchIndex";
import { SiteSettings } from "./SiteSettings";
import classes from "./UnifiedSettings.module.css";

export { UNIFIED_SECTIONS, resolveUnifiedSection };
export type { UnifiedSettingsSection, UnifiedSettingsSectionInput };

type Props = Readonly<{
  section?: UnifiedSettingsSectionInput;
  onSectionChange?: (next: UnifiedSettingsSection) => void;
}>;

const SECTION_META = [
  { id: "general", labelKey: "unifiedSettings.group.general", icon: IconSettings },
  { id: "library", labelKey: "unifiedSettings.group.library", icon: IconBook },
  { id: "ai", labelKey: "unifiedSettings.group.ai", icon: IconSparkles },
  { id: "private-space", labelKey: "unifiedSettings.group.privateSpace", icon: IconLock },
  { id: "access-backup", labelKey: "unifiedSettings.group.accessBackup", icon: IconDeviceMobile },
  { id: "tasks", labelKey: "unifiedSettings.group.tasks", icon: IconActivity },
] as const;

export function UnifiedSettings({ section = "general", onSectionChange }: Props) {
  const { t } = useTranslation();
  const { data: auth } = useAccessToken();
  const { data: userSelfDetails } = useFetchUserSelfDetailsQuery(auth?.access?.user_id.toString() ?? "");
  const isAdmin = Boolean(userSelfDetails?.is_superuser || auth?.access?.is_admin);

  const [query, setQuery] = useState("");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [forceOpsAi, setForceOpsAi] = useState(false);
  const [forceOpsTasks, setForceOpsTasks] = useState(false);

  const activeSection = resolveUnifiedSection(section, isAdmin);
  const matches = useMemo(() => filterSettingsSearch(query, isAdmin, t), [query, isAdmin, t]);

  useEffect(() => {
    if (!highlightId || typeof document === "undefined") return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(highlightId);
      el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }, 60);
    const clearTimer = window.setTimeout(() => setHighlightId(null), 2600);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightId, activeSection]);

  const handleSelectSearch = (entry: SettingsSearchEntry) => {
    if (entry.opsDrawer) {
      if (entry.section === "ai") setForceOpsAi(true);
      if (entry.section === "tasks") setForceOpsTasks(true);
    }
    onSectionChange?.(entry.section);
    setHighlightId(entry.id);
    setQuery("");
  };

  const targetProps = (id: string) => ({
    id,
    className: classes.highlightTarget,
    "data-highlighted": highlightId === id ? "true" : "false",
  });

  const navLabel = (sec: UnifiedSettingsSection) => {
    const meta = SECTION_META.find(item => item.id === sec);
    return meta ? t(meta.labelKey) : sec;
  };

  return (
    <SettingsPageFrame withSectionNav header={<PageHeader title={t("unifiedSettings.title")} />}>
      <div className={classes.shell}>
        <div className={classes.searchWrap}>
          <TextInput
            value={query}
            onChange={event => setQuery(event.currentTarget.value)}
            placeholder={t("unifiedSettings.searchPlaceholder")}
            aria-label={t("unifiedSettings.searchPlaceholder")}
            leftSection={<IconSearch size={16} />}
            rightSection={
              query ? (
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  aria-label={t("unifiedSettings.searchClear")}
                  onClick={() => setQuery("")}
                >
                  <IconX size={14} />
                </ActionIcon>
              ) : null
            }
            data-testid="settings-search-input"
          />
          {query.trim().length > 0 && (
            <div className={classes.searchResults} data-testid="settings-search-results">
              {matches.length === 0 ? (
                <Text size="sm" c="dimmed" p="sm">
                  {t("unifiedSettings.searchEmpty")}
                </Text>
              ) : (
                <Stack gap={2}>
                  {matches.map(item => (
                    <UnstyledButton
                      key={item.id}
                      className={classes.searchItem}
                      onClick={() => handleSelectSearch(item)}
                      data-testid={`settings-search-hit-${item.id}`}
                    >
                      <Group justify="space-between" gap="xs" wrap="nowrap">
                        <Text size="sm" fw={600} lineClamp={1}>
                          {t(item.titleKey)}
                        </Text>
                        <Badge size="xs" variant="light" color="gray">
                          {navLabel(item.section)}
                        </Badge>
                      </Group>
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {t(item.descKey)}
                      </Text>
                    </UnstyledButton>
                  ))}
                </Stack>
              )}
            </div>
          )}
        </div>

        <div className={classes.layout}>
          <nav className={classes.sidebar} aria-label={t("unifiedSettings.title")}>
            {SECTION_META.map(item => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <UnstyledButton
                  key={item.id}
                  className={classes.navButton}
                  data-active={isActive ? "true" : "false"}
                  data-testid={`settings-nav-${item.id}`}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSectionChange?.(item.id)}
                >
                  <Icon size={17} stroke={1.7} />
                  <span>{t(item.labelKey)}</span>
                </UnstyledButton>
              );
            })}
          </nav>

          <div className={classes.content}>
            {activeSection === "general" && (
              <Stack gap="md" data-testid="settings-panel-general">
                <div {...targetProps("setting-appearance")}>
                  <PrivacyVeilSettingsCard />
                </div>
                <div {...targetProps("setting-account")}>
                  <Settings embedded />
                </div>
              </Stack>
            )}

            {activeSection === "library" && (
              <Stack gap="md" data-testid="settings-panel-library">
                <div {...targetProps("setting-faces")}>
                  <FaceQuickActionsCard isAdmin={isAdmin} onOpenSection={onSectionChange} />
                </div>
                <div {...targetProps("setting-scan")}>
                  <Library embedded />
                </div>
                <div {...targetProps("setting-movies")}>
                  <MovieLibrarySettingsCard />
                </div>
              </Stack>
            )}

            {activeSection === "ai" && (
              <Stack gap="md" data-testid="settings-panel-ai">
                <div {...targetProps("setting-idle-recognition")}>
                  <Stack gap="md">
                    <IdleRecognitionControlCard />
                    {isAdmin && <IdleScheduleCard />}
                  </Stack>
                </div>
                <div {...targetProps("setting-content-review")}>
                  <ContentReviewSettingsCard />
                </div>
                {isAdmin && (
                  <div {...targetProps("setting-optional-components")}>
                    <OptionalComponentsCard />
                  </div>
                )}
                {isAdmin && (
                  <div {...targetProps("setting-comfyui")}>
                    <AIRestoreCard />
                  </div>
                )}
                {isAdmin && (
                  <div {...targetProps("setting-features")}>
                    <AdvancedSettingsGroup forceOpen={forceOpsAi}>
                      <FeaturesCard />
                    </AdvancedSettingsGroup>
                  </div>
                )}
              </Stack>
            )}

            {activeSection === "private-space" && (
              <Stack gap="md" data-testid="settings-panel-private-space">
                <div {...targetProps("setting-private-space")}>
                  <PrivateSpaceSettingsCard />
                </div>
              </Stack>
            )}

            {activeSection === "access-backup" && (
              <Stack gap="md" data-testid="settings-panel-access-backup">
                {isAdmin ? (
                  <>
                    <div {...targetProps("setting-access")}>
                      <Stack gap="md">
                        <AccessCard />
                        <AccessLimitSetting />
                        <OtherDevicesCard />
                      </Stack>
                    </div>
                    <div {...targetProps("setting-backup")}>
                      <DatabaseBackupCard />
                    </div>
                  </>
                ) : (
                  <Text size="sm" c="dimmed">
                    {t("adminarea.unauthorizeddescription")}
                  </Text>
                )}
              </Stack>
            )}

            {activeSection === "tasks" && (
              <Stack gap="md" data-testid="settings-panel-tasks">
                <div {...targetProps("setting-tasks")}>
                  <Stack gap="md">
                    <Text size="sm" c="dimmed">
                      {t("unifiedSettings.tasksDesc")}
                    </Text>
                    <JobList variant="mine" />
                  </Stack>
                </div>
                {isAdmin && (
                  <>
                    <div {...targetProps("setting-diagnostics")}>
                      <Stack gap="md">
                        <DiagnosticsCard />
                        <ServerLogsCard />
                        <ServiceList />
                        <AdminUserTable />
                      </Stack>
                    </div>
                    <div {...targetProps("setting-ops")}>
                      <AdvancedSettingsGroup forceOpen={forceOpsTasks}>
                        <SiteSettings />
                        <PublicGallerySetting />
                        <ErrorReportingCard />
                        <EmailSettings />
                      </AdvancedSettingsGroup>
                    </div>
                  </>
                )}
              </Stack>
            )}
          </div>
        </div>
      </div>
    </SettingsPageFrame>
  );
}
