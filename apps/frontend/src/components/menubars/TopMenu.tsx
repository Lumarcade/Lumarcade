import { ActionIcon, Box, Flex, Group, Tooltip } from "@mantine/core";
import { IconArrowLeft as ArrowLeft, IconEyeOff, IconSearch } from "@tabler/icons-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type React from "react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { LEFT_MENU_WIDTH, PAGE_GUTTER } from "../../uiConstants";
import { isPrivateDoor, libraryUrl } from "../../util/privateDoor";
import { DemoBadge } from "../demo/DemoBadge";
import { BackupEntry } from "../devices/BackupEntry";
import { useOptionalPrivacyVeil } from "../privacy/PrivacyVeilContext";
import { HeaderSearch } from "../search/HeaderSearch";
import { SearchFilterMenu } from "../search/SearchFilterMenu";
import { ColorModeSwitch } from "./ColorModeSwitch";
import { MobileAccount } from "./FooterMenu";
import { MobileBackButton } from "./MobileBackButton";
import { ProfileButton } from "./ProfileButton";
import { TopBarJobPill } from "./TopBarJobPill";
import classes from "./TopMenu.module.css";
import { TopMenuLogo } from "./TopMenuLogo";

export function TopMenu(): React.ReactNode {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [openingSearch, setOpeningSearch] = useState(false);
  const startSearch = () => {
    // Focus inside the tap so mobile keyboards can open before route loaders finish.
    flushSync(() => setOpeningSearch(true));
    void navigate({ to: "/search" }).finally(() => setOpeningSearch(false));
  };
  const quickSearch = !openingSearch && ["/", "/album", "/recommend"].includes(pathname.replace(/\/$/, "") || "/");
  const library = isPrivateDoor() ? libraryUrl() : null;
  const veil = useOptionalPrivacyVeil();
  // Centre both groups in the header instead of nudging them with margins, so
  // the search field and the 30px tiles share one midline.
  return (
    <Flex h="100%" align="center">
      {/* The logo on the sidebar's icon column (its rows' 10px margin plus 16px padding). */}
      <Group visibleFrom="sm" w={LEFT_MENU_WIDTH} flex="0 0 auto" pl={26} pr={10}>
        <TopMenuLogo />
      </Group>
      {/* The search field starts on the page content's left edge (the page gutter). */}
      <Group
        wrap="nowrap"
        gap="xs"
        w="100%"
        pl={{ base: "xs", sm: PAGE_GUTTER }}
        pr="xs"
        className={classes.topMenuGroup}
      >
        {library !== null && (
          <Tooltip label={t("sidemenu.backtolibrary")} position="bottom" withArrow>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={t("sidemenu.backtolibrary")}
              onClick={() => window.location.assign(library)}
            >
              <ArrowLeft size={20} stroke={1.75} />
            </ActionIcon>
          </Tooltip>
        )}
        <MobileBackButton />
        {!quickSearch && <HeaderSearch focusOnMount={openingSearch} rightActions={<SearchFilterMenu />} />}
        {/* display: flex on the wrappers, so each tile is centred itself rather
            than sitting on a text baseline (the avatar sat 3px higher). */}
        <Group wrap="nowrap" gap="xs" ml="auto">
          {quickSearch && (
            <ActionIcon onClick={startSearch} size="lg" variant="subtle" color="gray" aria-label={t("search.search")}>
              <IconSearch size={21} />
            </ActionIcon>
          )}
          <TopBarJobPill />
          <DemoBadge />
          {veil && (
            <Tooltip label={t("privacyVeil.trigger")} position="bottom" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="lg"
                data-testid="boss-key-btn"
                aria-label={t("privacyVeil.trigger")}
                onClick={veil.activateVeil}
              >
                <IconEyeOff size={18} stroke={1.75} />
              </ActionIcon>
            </Tooltip>
          )}
          <Box visibleFrom="sm" display="flex">
            <ColorModeSwitch />
          </Box>
          <BackupEntry />
          <Box hiddenFrom="sm">
            <MobileAccount />
          </Box>
          <Box visibleFrom="sm" display="flex">
            <ProfileButton />
          </Box>
        </Group>
      </Group>
    </Flex>
  );
}
