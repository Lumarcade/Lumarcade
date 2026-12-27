import { ActionIcon, Menu, Popover, Stack, Text, Tooltip } from "@mantine/core";
import { useDisclosure, useMediaQuery } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconDotsVertical, IconFilter } from "@tabler/icons-react";
import React, { useContext } from "react";
import { useTranslation } from "react-i18next";
import { SHEET_QUERY } from "../../theme/menuTheme";
import { ICON_SIZE, TOOLBAR_ACTION_SIZE } from "../../uiConstants";
import { BottomSheet } from "../common/BottomSheet";
import { toolbarLook } from "../common/toolbarLook";
import classes from "./HeaderActionsMenu.module.css";
import { FilterSortContext, ViewOptionsContext } from "./viewOptionsContext";

type Props = Readonly<{
  /** What the actions act on ("Person actions"): the button's label and tooltip. */
  label: string;
  /** The `Menu.Item`s; the destructive one last, after a `Menu.Divider`. */
  children?: React.ReactNode;
  /** The button, for a dialog opened from an item to hand focus back to when it closes. */
  triggerRef?: React.Ref<HTMLButtonElement>;
}>;

/**
 * The page header's ⋯ (Immich's and Google Photos' one overflow menu), always the last control of
 * the header: the page's less frequent actions (a person, an album, Manage faces, Empty trash)
 * and, in a photo list, "View options…" (ViewOptionsContext), which opens the display options in
 * a panel under the ⋯. A photo list with no other actions has no menu of one item (a click to
 * reach a click): its button is View options itself.
 *
 * Mantine unmounts the dropdown when an item is clicked, so a dialog an item opens is rendered
 * next to this menu, not inside it.
 */
export function HeaderActionsMenu({ label, children, triggerRef }: Props) {
  const { t } = useTranslation();
  const filterSort = useContext(FilterSortContext);
  const [filtering, setFiltering] = React.useState(false);
  const viewOptions = useContext(ViewOptionsContext);
  const [opened, { open, close }] = useDisclosure(false);
  const [viewOpened, view] = useDisclosure(false);
  const hasItems = React.Children.toArray(children).length > 0;
  const phone = useMediaQuery(SHEET_QUERY);
  if (!hasItems && !viewOptions && !(phone && filterSort)) return null;
  // Neutral while open, like the toolbar's other buttons; tinted only for a state that is on.
  const neutral = toolbarLook();
  const look = { ...neutral, className: `${neutral.className} ${classes.trigger}` };

  if (phone && (filterSort || viewOptions)) {
    const title = hasItems || filterSort ? label : t("photodisplay.viewoptionsbutton");
    return (
      <>
        <ActionIcon
          ref={triggerRef}
          {...look}
          size={TOOLBAR_ACTION_SIZE}
          aria-label={title}
          aria-expanded={opened}
          onClick={open}
        >
          <IconDotsVertical size={ICON_SIZE.toolbar} />
        </ActionIcon>
        <BottomSheet opened={opened} onClose={close} title={title}>
          <Stack p="md">
            {filterSort && (
              <div>
                <Text fw={600} mb="xs">
                  {t("hub.filterSort")}
                </Text>
                {filterSort}
              </div>
            )}
            {viewOptions && (
              <div>
                <Text fw={600} mb="xs">
                  {t("photodisplay.settings")}
                </Text>
                {viewOptions}
              </div>
            )}
            {hasItems && (
              <Menu opened={opened} onClose={close} returnFocus={false} withOverlay={false}>
                <div>{children}</div>
              </Menu>
            )}
          </Stack>
        </BottomSheet>
      </>
    );
  }
  // The display options open under the button: they hold sliders and segmented controls, which a
  // menu's arrow-key navigation would fight, so from the menu they open once it has closed.
  const withViewOptions = (button: React.ReactNode) => (
    // onChange, not onClose alone: a Popover with `opened` is controlled, so closing from the
    // outside (a click elsewhere, Escape) goes through onChange; without it the display options
    // stayed open until the button was pressed again.
    <Popover
      opened={viewOpened}
      onChange={next => (next ? view.open() : view.close())}
      position="bottom-end"
      width="min(320px, 94vw)"
      shadow="md"
      trapFocus
    >
      <Popover.Target>
        <span className={classes.anchor}>{button}</span>
      </Popover.Target>
      <Popover.Dropdown
        className={classes.panel}
        aria-label={t(filtering ? "hub.filterSort" : "photodisplay.settings")}
        role="dialog"
      >
        {filtering ? filterSort : viewOptions}
      </Popover.Dropdown>
    </Popover>
  );

  if (!hasItems && !filterSort) {
    const viewLabel = t("photodisplay.viewoptionsbutton");
    return withViewOptions(
      <Tooltip label={viewLabel} position="bottom" disabled={viewOpened}>
        <ActionIcon
          ref={triggerRef}
          {...look}
          mod={{ open: viewOpened }}
          size={TOOLBAR_ACTION_SIZE}
          aria-label={viewLabel}
          aria-expanded={viewOpened}
          onClick={view.toggle}
        >
          <IconDotsVertical size={ICON_SIZE.toolbar} />
        </ActionIcon>
      </Tooltip>
    );
  }

  const menu = (
    // An item that opens a dialog would lose the dialog's focus to the returning trigger
    <Menu
      position="bottom-end"
      returnFocus={false}
      opened={opened}
      onChange={next => {
        if (!next) return close();
        view.close();
        return open();
      }}
    >
      <Menu.Target>
        {/* Hidden while the menu is open: it would sit over the first item. */}
        <Tooltip label={label} position="bottom" disabled={opened || viewOpened}>
          <ActionIcon
            ref={triggerRef}
            {...look}
            mod={{ open: opened || viewOpened }}
            size={TOOLBAR_ACTION_SIZE}
            aria-label={label}
          >
            <IconDotsVertical size={ICON_SIZE.toolbar} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown className={classes.panel}>
        {filterSort && (
          <Menu.Item
            leftSection={<IconFilter size={ICON_SIZE.menu} />}
            onClick={() => {
              setFiltering(true);
              view.open();
            }}
          >
            {t("hub.filterSort")}
          </Menu.Item>
        )}
        {viewOptions ? (
          <>
            <Menu.Item
              leftSection={<IconAdjustmentsHorizontal size={ICON_SIZE.menu} />}
              onClick={() => {
                setFiltering(false);
                view.open();
              }}
            >
              {t("photodisplay.viewoptions")}
            </Menu.Item>
            {hasItems && <Menu.Divider />}
          </>
        ) : null}
        {children}
      </Menu.Dropdown>
    </Menu>
  );
  return viewOptions ? withViewOptions(menu) : menu;
}
