import { ActionIcon, Menu, Text, Tooltip, useComputedColorScheme, useMantineTheme } from "@mantine/core";
import { IconBrandGithub, IconChevronRight as ChevronRight, IconCopy as Copy, IconBook } from "@tabler/icons-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDuplicateStatsQuery } from "../../api_client/duplicates";
import { useAuth } from "../../hooks/useAuth";
import { useFormatLocale } from "../../hooks/useFormatLocale";
import { useIsDesktopLayout } from "../../hooks/useIsDesktopLayout";
import { LUMARCADE_GUIDE_LINK, LUMARCADE_REPO_LINK } from "../../uiConstants";
import { formatFileSize } from "../../util/fileSize";
import { getNavigationItems, isNavItemActive, TRASH_LINK } from "./navigation";
import { activePinnedLink, usePinnedDestinations } from "./pinnedDestinations";
import { SidebarExtras, useRecentAlbums, useShowRecentAlbums } from "./SidebarExtras";
import classes from "./SideMenuNarrow.module.css";
import { useShowsSharing } from "../sharing/useShowsSharing";
import { StorageCard } from "./StorageCard";
import { VersionItem } from "./VersionItem";

export function SideMenuNarrow(): React.JSX.Element {
  const { isAuthenticated } = useAuth();
  const showsSharing = useShowsSharing();
  const navigate = useNavigate();
  const [active, setActive] = useState("/");
  // The card is a nudge, not a live counter: the duplicate pages and their
  // mutations refresh these stats when it matters.
  const { data: duplicateStats } = useDuplicateStatsQuery({ staleTime: 5 * 60 * 1000 });
  const { colors } = useMantineTheme();
  const computedTheme = useComputedColorScheme("light");
  const defaultIconColor = computedTheme === "dark" ? colors.gray[3] : colors.dark[9];
  const location = useLocation();

  const { t } = useTranslation();
  const locale = useFormatLocale();
  const matches = useIsDesktopLayout();
  const pins = usePinnedDestinations(isAuthenticated);
  const [showRecent] = useShowRecentAlbums();
  const recentAlbums = useRecentAlbums();

  // Update active state when location changes
  useEffect(() => {
    setActive(location.pathname);
  }, [location.pathname]);

  if (!matches) {
    return <div />;
  }

  // One highlighted row: a pinned page, or a recent album, rather than its section as well.
  const onRecentAlbum = showRecent && recentAlbums.some(album => active === `/album/user/${album.id}`);
  const activePinned = activePinnedLink(pins.pinned, active);
  const coreItems = getNavigationItems(t, { isAuthenticated, showsSharing }).filter(
    item => item.link === "/" || item.link === TRASH_LINK
  );
  const links = coreItems.map(item => {
    if (item.display === false) {
      return null;
    }

    // Check if this menu item or any submenu item is active
    const isSubmenuItemActive = item.submenu?.some(subitem => subitem.link && active.startsWith(subitem.link));
    // A pinned page the path is on is the one marked, not the section that also holds it.
    const isItemActive =
      activePinned === null && !onRecentAlbum && (isNavItemActive(item, active) || isSubmenuItemActive);

    const link = (
      <a
        className={classes.link}
        data-active={isItemActive}
        aria-current={isItemActive ? "page" : undefined}
        aria-label={item.label}
        title={item.label}
        href={item.link}
        key={item.label}
        onClick={event => {
          // Let the browser open Ctrl/Cmd/Shift-clicks in a new tab or window.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
            return;
          }
          event.preventDefault();
          if (!item.submenu) {
            setActive(item.link);
            navigate({ to: item.link });
          }
        }}
      >
        <span className={classes.link_icon} aria-hidden>
          <item.icon size={20} stroke={1.75} />
        </span>
        <Text className={classes.link_text} size="sm">
          {item.label}
        </Text>
        {item.submenu && <ChevronRight size={16} className={classes.chevron} />}
      </a>
    );

    if (item.submenu) {
      return (
        <Menu key={item.label} withArrow position="right-start" width={200}>
          <Menu.Target>{link}</Menu.Target>

          <Menu.Dropdown>
            {item.submenu.map(subitem => {
              const idx = item.submenu?.indexOf(subitem);
              if (subitem.header) {
                return (
                  <Menu.Label color="gray" key={idx}>
                    {subitem.header}
                  </Menu.Label>
                );
              }
              if (subitem.separator) {
                return <Menu.Divider key={idx} />;
              }
              const { icon: SubmenuIcon, link: submenuLink } = subitem;
              const onClick = (event: { preventDefault: () => void }) => {
                event.preventDefault();
                if (submenuLink === undefined) {
                  return;
                }
                setActive(submenuLink);
                navigate({ to: submenuLink });
              };
              const icon = (
                <ActionIcon component="span" variant="light" color={subitem.color ? subitem.color : defaultIconColor}>
                  {SubmenuIcon && <SubmenuIcon />}
                </ActionIcon>
              );
              return (
                <Menu.Item key={idx} onClick={onClick} leftSection={icon}>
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

  const pendingDuplicates = duplicateStats?.pending_duplicates ?? 0;
  const showCleanupCard = isAuthenticated && pendingDuplicates > 0 && !active.startsWith("/organizing");

  // The icons are spans (as in the links above): the row is the control, so
  // they are neither tab stops nor buttons nested in the anchors. The labels
  // use the same Text as the links above so weight and alignment match.
  const [photosLink, trashLink] = links;
  return (
    <nav className={classes.nav}>
      <div className={classes.links}>
        {photosLink}
        {isAuthenticated ? (
          <SidebarExtras
            pathname={active}
            available={pins.available}
            pinned={pins.pinned}
            activePinned={activePinned}
            isPinned={pins.isPinned}
            onTogglePin={pins.toggle}
            recentAlbums={recentAlbums}
            afterPinned={trashLink}
          />
        ) : (
          trashLink
        )}
      </div>
      <div className={classes.bottom_links}>
        {showCleanupCard && (
          <a
            className={classes.cleanup}
            href="/organizing/duplicates"
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                return;
              }
              event.preventDefault();
              navigate({ to: "/organizing/$tab", params: { tab: "duplicates" } });
            }}
          >
            <Text size="sm" fw={500} className={classes.cleanup_title}>
              <Copy size={16} />
              {t("sidemenu.cleanup.title", { count: pendingDuplicates })}
            </Text>
            {duplicateStats && duplicateStats.potential_savings_bytes > 0 && (
              <Text size="xs">
                {t("sidemenu.cleanup.savings", {
                  size: formatFileSize(duplicateStats.potential_savings_bytes, locale),
                })}
              </Text>
            )}
          </a>
        )}
        {/* Storage as a quiet card, like the storage meter at the bottom of Google Photos' and
            Immich's navigation: the numbers are on the card, not in a tooltip. One row per disk
            the library lives on, the real capacity of the photo disk. */}
        <StorageCard />
        {/* Version, then docs and support as two icon buttons: one quiet line, as Immich ends its
            sidebar with a status line (1.6.0.34). */}
        <div className={classes.footer_line}>
          <VersionItem />
          <div className={classes.footer_actions}>
            <Tooltip label={t("docs")}>
              <ActionIcon
                component="a"
                href={LUMARCADE_GUIDE_LINK}
                target="_blank"
                rel="noreferrer"
                variant="subtle"
                color="gray"
                size="md"
                aria-label={t("docs")}
              >
                <IconBook size={16} stroke={1.75} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="GitHub">
              <ActionIcon
                component="a"
                href={LUMARCADE_REPO_LINK}
                target="_blank"
                rel="noreferrer"
                variant="subtle"
                color="gray"
                size="md"
                aria-label="GitHub"
              >
                <IconBrandGithub size={16} stroke={1.75} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
      </div>
    </nav>
  );
}
