import { Divider, Flex, Menu, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconPhoto } from "@tabler/icons-react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import React, { useCallback, useEffect, useRef } from "react";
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
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const { data: user } = useCurrentUserSelfDetailsQuery();
  // Uploads still being imported (#2739), as at the top of the desktop account menu.
  const openImports = useOptionalUploadProcessing()?.openImports ?? [];
  const { mutate: logout } = useLogoutMutation();
  const { requestLogout, modalProps } = useLogoutGuard(() => logout());
  const { canQuit, requestQuit, modalProps: quitModalProps } = useQuitDesktopApp(user);
  const [sheetOpened, { open: openSheet, close: closeSheet }] = useDisclosure(false);
  const lastVideoTapRef = useRef(0);
  const videoTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPendingVideoTap = useCallback(() => {
    if (videoTapTimerRef.current !== null) {
      clearTimeout(videoTapTimerRef.current);
      videoTapTimerRef.current = null;
    }
    lastVideoTapRef.current = 0;
  }, []);

  useEffect(() => cancelPendingVideoTap, [cancelPendingVideoTap]);

  useEffect(() => {
    if (videoTapTimerRef.current !== null) {
      clearTimeout(videoTapTimerRef.current);
      videoTapTimerRef.current = null;
    }
  }, [pathname]);

  const isPhotosMode = pathname === "/photos" || pathname.startsWith("/photos/");

  const handleVideosTap = (event: React.MouseEvent) => {
    event.preventDefault();
    const now = Date.now();
    if (now - lastVideoTapRef.current <= 400) {
      cancelPendingVideoTap();
      void navigate({ to: isPhotosMode ? "/videos" : "/photos" });
      return;
    }
    lastVideoTapRef.current = now;
    if (videoTapTimerRef.current !== null) {
      clearTimeout(videoTapTimerRef.current);
    }
    videoTapTimerRef.current = setTimeout(() => {
      videoTapTimerRef.current = null;
      lastVideoTapRef.current = 0;
      void navigate({ to: isPhotosMode ? "/photos" : "/videos" });
    }, 400);
  };

  const handleVideosDoubleClick = (event: React.MouseEvent) => {
    event.preventDefault();
    cancelPendingVideoTap();
    void navigate({ to: isPhotosMode ? "/videos" : "/photos" });
  };

  // Three sections and the account button (1.6.0.26): Trash and the private
  // space are rare destinations, so they sit in the account sheet, as Google
  // Photos' and Immich's phone tabs do.
  const navigationItems = phoneNavigationItems(getNavigationItems(t, { isAuthenticated, showsSharing }));

  const links = navigationItems.map(item => {
    const key = item.label;

    if (item.display === false) {
      return null;
    }

    // A Material-style bottom bar: icon over a short label, the current
    // section marked by a tinted pill behind its icon (one accent for every tab).
    const isVideosTab = item.link === "/videos";
    const tabSwapMode = isVideosTab ? (isPhotosMode ? "photos" : "videos") : undefined;
    const displayIcon =
      isVideosTab && isPhotosMode ? (
        <IconPhoto size={22} stroke={1.75} />
      ) : (
        <item.icon size={22} stroke={1.75} />
      );
    const displayLabel = isVideosTab && isPhotosMode ? t("sidemenu.photosOnlyShort") : item.label;
    const active = isNavItemActive(item, pathname);
    const content = (
      <>
        <span className={classes.pill} data-swap-mode={tabSwapMode} key={tabSwapMode ? `pill-${tabSwapMode}` : undefined} aria-hidden>
          {displayIcon}
        </span>
        <span className={classes.label} data-swap-mode={tabSwapMode} key={tabSwapMode ? `lbl-${tabSwapMode}` : undefined}>
          {displayLabel}
        </span>
      </>
    );
    const link = item.submenu ? (
      <UnstyledButton key={key} className={classes.tab} data-active={active} onClick={cancelPendingVideoTap}>
        {content}
      </UnstyledButton>
    ) : (
      <UnstyledButton
        key={key}
        component={Link}
        to={item.link}
        // Fuzzy matching would mark "/" as the current page everywhere.
        activeOptions={{ exact: true }}
        aria-current={active ? "page" : undefined}
        className={classes.tab}
        data-active={active}
        onClick={item.link === "/videos" ? handleVideosTap : cancelPendingVideoTap}
        onDoubleClick={item.link === "/videos" ? handleVideosDoubleClick : undefined}
      >
        {content}
      </UnstyledButton>
    );

    if (item.submenu) {
      return (
        <Menu withArrow position="top" width={200} key={key}>
          <Menu.Target>{link}</Menu.Target>

          <Menu.Dropdown>
            {item.submenu.map(subitem => {
              const subkey = `sub-${subitem.label}`;
              if (subitem.header) {
                return <Menu.Label key={subkey}>{subitem.header}</Menu.Label>;
              }
              if (subitem.separator) {
                return <Divider key={subkey} />;
              }
              const { icon: SubmenuIcon, link: submenuLink } = subitem;
              const submenuIcon = SubmenuIcon ? <SubmenuIcon size={14} color={subitem.color} /> : undefined;
              return (
                <Menu.Item
                  key={subkey}
                  leftSection={submenuIcon}
                  onClick={() => {
                    cancelPendingVideoTap();
                    if (submenuLink !== undefined) {
                      void navigate({ to: submenuLink });
                    }
                  }}
                >
                  {subitem.label}
                </Menu.Item>
              );
            })}
          </Menu.Dropdown>
        </Menu>
      );
    }

    return link;
  });

  return (
    <Flex className={classes.bar} justify="space-around" align="center">
      {links}
      <UnstyledButton
        className={classes.tab}
        aria-label={t("topmenu.accountmenu")}
        onClick={() => {
          cancelPendingVideoTap();
          openSheet();
        }}
      >
        <span className={classes.pill} aria-hidden>
          <UserAvatar user={user} size={26} />
        </span>
        <span className={classes.label} aria-hidden>
          {user ? user.username : ""}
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
    </Flex>
  );
}
