import { Flex, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { Link, useLocation } from "@tanstack/react-router";
import type React from "react";
import { useTranslation } from "react-i18next";
import { useLogoutMutation } from "../../api_client/auth";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { useAuth } from "../../hooks/useAuth";
import { UserAvatar } from "../common/UserAvatar";
import { QuitDesktopAppModal } from "../desktopapp/QuitDesktopAppModal";
import { useQuitDesktopApp } from "../desktopapp/useQuitDesktopApp";
import { useShowsSharing } from "../sharing/useShowsSharing";
import { LogoutWhileUploadingModal, useLogoutGuard, useOptionalUploadProcessing } from "../upload";
import { AccountSheet } from "./AccountSheet";
import classes from "./FooterMenu.module.css";
import { getNavigationItems, isNavItemActive, phoneNavigationItems } from "./navigation";

export function FooterMenu(): React.JSX.Element {
  const { isAuthenticated } = useAuth();
  const showsSharing = useShowsSharing();

  const { pathname } = useLocation();
  const { t } = useTranslation();
  const items = phoneNavigationItems(getNavigationItems(t, { isAuthenticated, showsSharing }));
  return (
    <Flex className={classes.bar} justify="space-around" align="center">
      {items.map(item => {
        const active = isNavItemActive(item, pathname);
        return (
          <UnstyledButton
            key={item.link}
            component={Link}
            to={item.link}
            activeOptions={{ exact: true }}
            aria-current={active ? "page" : undefined}
            className={classes.tab}
            data-active={active}
          >
            <span className={classes.pill} aria-hidden>
              <item.icon size={22} stroke={1.75} />
            </span>
            <span className={classes.label}>{item.label}</span>
          </UnstyledButton>
        );
      })}
    </Flex>
  );
}

export function MobileAccount() {
  const { t } = useTranslation();
  const { data: user } = useCurrentUserSelfDetailsQuery();
  // Uploads still being imported (#2739), as at the top of the desktop account menu.
  const openImports = useOptionalUploadProcessing()?.openImports ?? [];
  const { mutate: logout } = useLogoutMutation();
  const { requestLogout, modalProps } = useLogoutGuard(() => logout());
  const { canQuit, requestQuit, modalProps: quitModalProps } = useQuitDesktopApp(user);
  const [sheetOpened, { open: openSheet, close: closeSheet }] = useDisclosure(false);
  return (
    <>
      <UnstyledButton w={36} h={40} aria-label={t("topmenu.accountmenu")} onClick={openSheet}>
        <span className={classes.pill} aria-hidden>
          <UserAvatar user={user} size={26} />
        </span>
      </UnstyledButton>
      <AccountSheet
        opened={sheetOpened}
        onClose={closeSheet}
        user={user}
        imports={openImports}
        onLogout={requestLogout}
        onQuit={canQuit ? requestQuit : undefined}
      />
      <LogoutWhileUploadingModal {...modalProps} />
      <QuitDesktopAppModal {...quitModalProps} />
    </>
  );
}
