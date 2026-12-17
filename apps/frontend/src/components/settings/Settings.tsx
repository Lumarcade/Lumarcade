import { userKeys, type User } from "@librephotos/api-client";
import { Stack, Text, Title } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccessToken } from "../../api_client/auth";
import { useApplyDateRules } from "../../api_client/jobs/hooks";
import { useUserSettingDefaultsQuery } from "../../api_client/settings/hooks/useUserSettingDefaultsQuery";
import { useFetchUserSelfDetailsQuery } from "../../api_client/user/hooks";
import { PageHeader } from "../PageHeader";
import { SettingsPageFrame } from "../SettingsPageFrame";
import { useShowsSharing } from "../sharing/useShowsSharing";
import { AccountCard } from "./AccountCard";
import { AdvancedSettingsGroup } from "./AdvancedSettingsGroup";
import { changedSettings } from "./changedSettings";
import { InterfaceCard } from "./InterfaceCard";
import { PhotosArea } from "./PhotosArea";
import { PrivateSpaceSettingsCard } from "./PrivateSpaceSettingsCard";
import { RecognitionArea } from "./RecognitionArea";
import { SaveChangesDialog } from "./SaveChangesDialog";
import { SETTINGS_SECTIONS } from "./sectionIds";
import { SectionNav } from "./SectionNav";
import { SettingsCard } from "./SettingsCard";
import { SettingsModeSwitch } from "./SettingsModeSwitch";
import { SharingArea } from "./SharingArea";
import { useSettingsMode } from "./useSettingsMode";
import { useUserSettingsDraft } from "./useUserSettingsDraft";
import { VideoPlaybackCard } from "./VideoPlaybackCard";

export function Settings({ embedded = false }: Readonly<{ embedded?: boolean }> = {}) {
  const { data: auth } = useAccessToken();
  const { data: userSelfDetails } = useFetchUserSelfDetailsQuery(auth?.access?.user_id.toString() ?? "");
  const draft = useUserSettingsDraft(userSelfDetails);
  const showsSharing = useShowsSharing();
  const editedUserDetails = draft.user;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: defaults } = useUserSettingDefaultsQuery();
  // Saved date rules only apply to new scans: offer to apply them to the library too (#437).
  const [dateRulesSaved, setDateRulesSaved] = useState(false);
  const applyDateRules = useApplyDateRules();
  const { mode, setMode, isFull } = useSettingsMode();

  useEffect(() => {
    if (auth?.access?.user_id) {
      queryClient.invalidateQueries({ queryKey: userKeys.selfDetails() });
    }
  }, [auth?.access?.user_id, queryClient]);

  if (!userSelfDetails || !editedUserDetails) {
    return null;
  }

  const edit = (patch: Partial<User>) => draft.edit(user => ({ ...user, ...patch }));
  const cardProps = { user: editedUserDetails, onChange: edit };

  const changed = changedSettings(editedUserDetails, defaults);
  const changedLabels = (area: keyof typeof changed) => changed[area].map(label => t(label));

  const sections = [
    { id: SETTINGS_SECTIONS.interface, label: t("usersettings.look.title") },
    { id: SETTINGS_SECTIONS.account, label: t("usersettings.account.title") },
    { id: SETTINGS_SECTIONS.photos, label: t("usersettings.photos.title") },
    { id: SETTINGS_SECTIONS.recognition, label: t("usersettings.recognition.title") },
    { id: SETTINGS_SECTIONS.sharing, label: t("sidemenu.sharing") },
    { id: "private-space", label: t("sidemenu.privatespace") },
  ];

  const body = (
    <>
      <Stack>
        {!embedded && <SettingsModeSwitch mode={mode} onChange={setMode} />}
        <InterfaceCard {...cardProps} />
        <AccountCard user={userSelfDetails} />
        <PhotosArea
          {...cardProps}
          saved={userSelfDetails}
          changed={changedLabels("photos")}
          dateRulesOffer={{
            shown: dateRulesSaved,
            onApply: applyDateRules.start,
            onClose: () => setDateRulesSaved(false),
          }}
        />
        {!embedded && <PrivateSpaceSettingsCard />}
        <AdvancedSettingsGroup
          isFull={isFull}
          sectionIds={[
            SETTINGS_SECTIONS.recognition,
            SETTINGS_SECTIONS.scan,
            SETTINGS_SECTIONS.faces,
            SETTINGS_SECTIONS.captions,
            SETTINGS_SECTIONS.sharing,
            SETTINGS_SECTIONS.links,
            SETTINGS_SECTIONS.video,
          ]}
        >
          <RecognitionArea {...cardProps} changed={changedLabels("recognition")} />
          <SharingArea {...cardProps} changed={changedLabels("sharing")} />
          <SettingsCard id={SETTINGS_SECTIONS.video}>
            <Stack gap="xs">
              <Title order={4}>{t("settings.videoCacheTitle")}</Title>
              <Text size="sm" c="dimmed">
                {t("settingsMode.videoCacheHint")}
              </Text>
              <VideoPlaybackCard user={editedUserDetails} onChange={edit} />
            </Stack>
          </SettingsCard>
        </AdvancedSettingsGroup>
      </Stack>
      {/* A refused save keeps the edits and the prompt, so the edits can be fixed. */}
      <SaveChangesDialog
        opened={draft.pending}
        saving={draft.saving}
        onSave={() => {
          const rulesChanged = editedUserDetails.datetime_rules !== userSelfDetails.datetime_rules;
          void draft.save().then(saved => {
            if (saved && rulesChanged) setDateRulesSaved(true);
          });
        }}
        onCancel={draft.discard}
      />
    </>
  );

  if (embedded) return body;

  return (
    <SettingsPageFrame withSectionNav header={<PageHeader title={t("settings.header")} />}>
      <SectionNav sections={sections}>{body}</SectionNav>
    </SettingsPageFrame>
  );
}
