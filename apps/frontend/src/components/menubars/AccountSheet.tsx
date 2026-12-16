import type { ImportJob, User } from "@librephotos/api-client";
import type { MantineColorScheme } from "@mantine/core";
import { Divider, Group, SegmentedControl, Stack, Text, UnstyledButton, useMantineColorScheme } from "@mantine/core";
import type { Icon } from "@tabler/icons-react";
import {
  IconAdjustments,
  IconArrowLeft,
  IconArrowsShuffle,
  IconBook,
  IconCloudUpload,
  IconListDetails,
  IconLock,
  IconLogout,
  IconSettings,
  IconTrash,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { queryClient } from "../../api_client/api";
import { useFetchImageTagQuery } from "../../api_client/server";
import { useLockVaultMutation } from "../../api_client/vault/hooks";
import { isPrivateDoor, libraryUrl, privateAlbumUrl } from "../../util/privateDoor";
import { clearUserSessionStorage } from "../../util/storage";
import { BottomSheet } from "../common/BottomSheet";
import { UserAvatar, userDisplayName } from "../common/UserAvatar";
import classes from "./AccountSheet.module.css";
import { ImportJobMenuSection } from "./ImportJobMenuSection";
import { TRASH_LINK } from "./navigation";

const SCHEMES = ["light", "dark", "auto"] as const satisfies readonly MantineColorScheme[];
const isScheme = (value: string): value is MantineColorScheme => SCHEMES.some(scheme => scheme === value);

type Row = Readonly<{ icon: Icon; label: string; onClick: () => void }>;

type Props = Readonly<{
  onQuit?: () => void;
  opened: boolean;
  onClose: () => void;
  user: User | undefined;
  imports: ImportJob[];
  onLogout: () => void;
}>;

/**
 * The phone's account menu as a bottom sheet over a dimmed page, as Google Photos opens it: who is
 * signed in, the colour scheme as Light / Dark / Auto, then the account pages in finger-sized rows.
 */
export function AccountSheet({ opened, onClose, user, imports, onLogout, onQuit }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const imageTag = useFetchImageTagQuery();
  const version = imageTag.data?.image_tag;
  const go = (to: string) => () => {
    onClose();
    void navigate({ to });
  };
  const door = isPrivateDoor();
  const albumUrl = door ? null : privateAlbumUrl();
  const library = door ? libraryUrl() : null;
  const lockVault = useLockVaultMutation();
  const lockPrivateDoor = () => {
    onClose();
    lockVault.mutate(undefined, {
      onSettled: () => {
        queryClient.clear();
        clearUserSessionStorage();
        window.location.replace(window.location.href);
      },
    });
  };
  const openPrivateAlbum = () => {
    onClose();
    if (albumUrl) {
      window.open(albumUrl, "_blank", "noopener");
    } else {
      void navigate({ to: "/vault" });
    }
  };
  const rows: Row[] = [
    ...(door
      ? []
      : [
          { icon: IconBook, label: t("topmenu.library"), onClick: go("/library") },
          // 增量备份：从相册选照片，只传新的（1.6.0.55）。
          { icon: IconCloudUpload, label: t("backup.title"), onClick: go("/upload/backup") },
          { icon: IconUser, label: t("topmenu.profile"), onClick: go("/profile") },
          { icon: IconSettings, label: t("topmenu.settings"), onClick: go("/settings") },
          { icon: IconListDetails, label: t("topmenu.jobs"), onClick: go("/jobs") },
          { icon: IconUsers, label: t("sidemenu.sharing"), onClick: go("/sharing") },
        ]),
    // Rare destinations the phone's bottom bar leaves out (1.6.0.26).
    ...(library
      ? [
          {
            icon: IconArrowLeft,
            label: t("sidemenu.backtolibrary"),
            onClick: () => {
              onClose();
              window.location.assign(library);
            },
          },
        ]
      : []),
    { icon: IconArrowsShuffle, label: t("sidemenu.roam"), onClick: go("/roam") },
    ...(door
      ? [{ icon: IconLock, label: t("vault.lock"), onClick: lockPrivateDoor }]
      : [{ icon: IconLock, label: t("sidemenu.privatespace"), onClick: openPrivateAlbum }]),
    { icon: IconTrash, label: t("photos.deleted"), onClick: go(TRASH_LINK) },
    ...(user?.is_superuser && !door
      ? [{ icon: IconAdjustments, label: t("topmenu.adminarea"), onClick: go("/admin") }]
      : []),
  ];

  return (
    <BottomSheet opened={opened} onClose={onClose} label={t("topmenu.accountmenu")}>
      {user && (
        <Group gap="sm" wrap="nowrap" px="md" pb="sm">
          <UserAvatar user={user} size={40} />
          <Stack gap={0} miw={0}>
            <Text fw={600} truncate>
              {userDisplayName(user)}
            </Text>
            <Text size="sm" c="dimmed" truncate>
              {user.username}
            </Text>
          </Stack>
        </Group>
      )}
      {imports.length > 0 && <ImportJobMenuSection imports={imports} divider={false} />}
      <SegmentedControl
        fullWidth
        mx="md"
        mb="sm"
        aria-label={t("settings.colorscheme.title")}
        value={colorScheme}
        onChange={value => isScheme(value) && setColorScheme(value)}
        data={[
          { value: "light", label: t("settings.colorscheme.light") },
          { value: "dark", label: t("settings.colorscheme.dark") },
          { value: "auto", label: t("settings.colorscheme.auto") },
        ]}
      />
      <Divider />
      <div role="menu" aria-label={t("topmenu.accountmenu")} className={classes.rows}>
        {rows.map(row => (
          <UnstyledButton key={row.label} role="menuitem" className={classes.row} onClick={row.onClick}>
            <row.icon size={20} stroke={1.75} aria-hidden />
            {row.label}
          </UnstyledButton>
        ))}
        <Divider my={4} />
        {onQuit && (
          <UnstyledButton role="menuitem" className={classes.row} onClick={() => {
            onClose();
            onQuit();
          }}>
            <IconLogout size={20} stroke={1.75} aria-hidden />
            {t("desktopapp.quit")}
          </UnstyledButton>
        )}
        <UnstyledButton
          role="menuitem"
          className={classes.row}
          onClick={() => {
            onClose();
            onLogout();
          }}
        >
          <IconLogout size={20} stroke={1.75} aria-hidden />
          {t("topmenu.logout")}
        </UnstyledButton>
      </div>
      {version && (
        <Text size="xs" c="dimmed" ta="center" py="sm">
          {t("version", { version })}
        </Text>
      )}
    </BottomSheet>
  );
}
