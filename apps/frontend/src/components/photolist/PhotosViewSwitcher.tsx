import { Badge, Menu, UnstyledButton } from "@mantine/core";
import {
  IconAlbumOff as AlbumOff,
  IconArchive as Archive,
  IconCalendar as Calendar,
  IconCheck as Check,
  IconChevronDown as ChevronDown,
  IconClock as Clock,
  IconCopy as Copy,
  IconEyeOff as EyeOff,
  IconFileText as FileText,
  IconGlobe as Globe,
  IconMapPinOff as MapPinOff,
  IconScreenshot as Screenshot,
  IconSparkles as Sparkles,
  IconLayersSubtract as Stacks,
  IconStar as Star,
} from "@tabler/icons-react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { useDuplicateStatsQuery } from "../../api_client/duplicates";
import { ICON_SIZE } from "../../uiConstants";
import { isPrivateDoor } from "../../util/privateDoor";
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
  "/screenshots",
  "/documents",
];

export function isPhotosView(pathname: string) {
  return pathname === "/" || SWITCHER_PREFIXES.some(prefix => pathname.startsWith(prefix));
}

// Its own component so the stats are only fetched once the dropdown is open.
function DuplicatesMenuItem({ onClick }: Readonly<{ onClick: () => void }>) {
  const { t } = useTranslation();
  const { data: stats } = useDuplicateStatsQuery();
  const pending = stats?.pending_duplicates ?? 0;

  return (
    <Menu.Item
      leftSection={<Copy size={ICON_SIZE.menu} />}
      rightSection={
        pending > 0 ? (
          <Badge size="sm" variant="light" color="gray" circle={pending < 10}>
            {pending}
          </Badge>
        ) : null
      }
      onClick={onClick}
    >
      {t("sidemenu.duplicates")}
    </Menu.Item>
  );
}

// The page title as a menu of the Photos views, with a check mark on the current one. Its icons are
// the theme's dimmed ones, like every menu's. The dropdown opens under the title's left edge.
// `publicName` is the signed-in user's name, for My Public Photos.
export function PhotosViewSwitcher({
  title,
  publicName,
  hidePrimaryViews,
}: Readonly<{ title: string; publicName: string; hidePrimaryViews: boolean }>) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useRouter().state.location;
  const currentView = (to: string) => (pathname === to ? <Check size={ICON_SIZE.inline} /> : null);
  const door = isPrivateDoor();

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
          <Menu.Item leftSection={<Calendar size={ICON_SIZE.menu} />} onClick={() => void navigate({ to: "/" })}>
            {t("sidemenu.timeline")}
          </Menu.Item>
        )}

        <Menu.Item
          leftSection={<Calendar size={ICON_SIZE.menu} />}
          rightSection={currentView("/notimestamp")}
          onClick={() => void navigate({ to: "/notimestamp" })}
        >
          {t("sidemenu.withouttimestamp")}
        </Menu.Item>

        <Menu.Item
          leftSection={<MapPinOff size={ICON_SIZE.menu} />}
          rightSection={currentView("/nolocation")}
          onClick={() => void navigate({ to: "/nolocation" })}
        >
          {t("sidemenu.withoutlocation")}
        </Menu.Item>

        <Menu.Item
          leftSection={<AlbumOff size={ICON_SIZE.menu} />}
          rightSection={currentView("/noalbum")}
          onClick={() => void navigate({ to: "/noalbum" })}
        >
          {t("sidemenu.notinalbum")}
        </Menu.Item>

        <Menu.Divider />

        <Menu.Item
          leftSection={<Clock size={ICON_SIZE.menu} />}
          rightSection={currentView("/recent")}
          onClick={() => void navigate({ to: "/recent" })}
        >
          {t("sidemenu.recentlyadded")}
        </Menu.Item>

        <Menu.Item leftSection={<Sparkles size={ICON_SIZE.menu} />} onClick={() => void navigate({ to: "/memories" })}>
          {t("sidemenu.memories")}
        </Menu.Item>

        <Menu.Divider />

        {!door && (
          <Menu.Item
            leftSection={<EyeOff size={ICON_SIZE.menu} />}
            rightSection={currentView("/hidden")}
            onClick={() => void navigate({ to: "/hidden" })}
          >
            {t("sidemenu.hidden")}
          </Menu.Item>
        )}

        <Menu.Item
          leftSection={<Archive size={ICON_SIZE.menu} />}
          rightSection={currentView("/archived")}
          onClick={() => void navigate({ to: "/archived" })}
        >
          {t("sidemenu.archive")}
        </Menu.Item>

        <Menu.Item
          leftSection={<Star size={ICON_SIZE.menu} />}
          rightSection={currentView("/favorites")}
          onClick={() => void navigate({ to: "/favorites" })}
        >
          {t("sidemenu.favorites")}
        </Menu.Item>

        {/* Media type lives in the timeline's filter alone (1.6.0.34): "Only
            photos" and "Videos" here were the same view twice, reached two
            ways. The pages stay, for links made before this. */}

        <Menu.Item
          leftSection={<Screenshot size={ICON_SIZE.menu} />}
          rightSection={currentView("/screenshots")}
          onClick={() => void navigate({ to: "/screenshots" })}
        >
          {t("sidemenu.screenshots")}
        </Menu.Item>

        <Menu.Item
          leftSection={<FileText size={ICON_SIZE.menu} />}
          rightSection={currentView("/documents")}
          onClick={() => void navigate({ to: "/documents" })}
        >
          {t("sidemenu.documents")}
        </Menu.Item>

        {!door && (
          <>
            <Menu.Item
              leftSection={<Globe size={ICON_SIZE.menu} />}
              onClick={() => void navigate({ to: "/public/$users", params: { users: publicName } })}
            >
              {t("sidemenu.mypublicphotos")}
            </Menu.Item>

            <Menu.Divider />
            <Menu.Label>{t("sidemenu.organizing")}</Menu.Label>

            <DuplicatesMenuItem
              onClick={() => void navigate({ to: "/organizing/$tab", params: { tab: "duplicates" } })}
            />

            <Menu.Item
              leftSection={<Stacks size={ICON_SIZE.menu} />}
              onClick={() => void navigate({ to: "/organizing/$tab", params: { tab: "stacks" } })}
            >
              {t("sidemenu.stacks")}
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
