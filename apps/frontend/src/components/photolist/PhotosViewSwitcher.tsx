import { Menu, UnstyledButton } from "@mantine/core";
import {
  IconCalendar as Calendar,
  IconCheck as Check,
  IconChevronDown as ChevronDown,
  IconClock as Clock,
  IconSparkles as Sparkles,
  IconStar as Star,
} from "@tabler/icons-react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import classes from "./PhotosViewSwitcher.module.css";

// The pages whose title is the Photos view switcher.
const SWITCHER_PREFIXES = [
  "/hidden",
  "/archived",
  "/favorites",
  "/notimestamp",
  "/nolocation",
  "/noalbum",
  "/recent",
  "/user/",
  "/photos",
  "/videos",
  "/screenshots",
  "/documents",
];

export function isPhotosView(pathname: string) {
  return pathname === "/" || SWITCHER_PREFIXES.some(prefix => pathname.startsWith(prefix));
}

// The page title as a menu of the 4 primary gallery views, with a check mark on the current one.
export function PhotosViewSwitcher({
  title,
  hidePrimaryViews,
}: Readonly<{ title: string; publicName?: string; hidePrimaryViews: boolean }>) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useRouter().state.location;
  const currentView = (to: string) => (pathname === to ? <Check size={ICON_SIZE.inline} /> : null);

  return (
    <Menu position="bottom-start" offset={4}>
      {/* A real button, so the view switcher is reachable from the keyboard. */}
      <Menu.Target>
        <UnstyledButton fz="inherit" className={classes.trigger}>
          {title} <ChevronDown size={ICON_SIZE.toolbar} className={classes.chevron} />
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown>
        {!hidePrimaryViews && (
          <Menu.Item
            leftSection={<Calendar size={ICON_SIZE.menu} />}
            rightSection={currentView("/")}
            onClick={() => void navigate({ to: "/" })}
          >
            {t("sidemenu.timeline")}
          </Menu.Item>
        )}

        <Menu.Item
          leftSection={<Clock size={ICON_SIZE.menu} />}
          rightSection={currentView("/recent")}
          onClick={() => void navigate({ to: "/recent" })}
        >
          {t("sidemenu.recentlyadded")}
        </Menu.Item>

        <Menu.Item
          leftSection={<Star size={ICON_SIZE.menu} />}
          rightSection={currentView("/favorites")}
          onClick={() => void navigate({ to: "/favorites" })}
        >
          {t("sidemenu.favorites")}
        </Menu.Item>

        <Menu.Item
          leftSection={<Sparkles size={ICON_SIZE.menu} />}
          rightSection={currentView("/memories")}
          onClick={() => void navigate({ to: "/memories" })}
        >
          {t("sidemenu.memories")}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
