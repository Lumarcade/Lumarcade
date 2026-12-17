import type { PhotoOrder } from "@librephotos/api-client";
import {
  ActionIcon,
  Badge,
  Button,
  Divider,
  Group,
  Indicator,
  Popover,
  SegmentedControl,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconAlbumOff as AlbumOff,
  IconCalendarOff as CalendarOff,
  IconCheck as Check,
  IconCopy as Copy,
  IconFileText as FileText,
  IconFilter as Filter,
  IconLayersSubtract as Stacks,
  IconMapPinOff as MapPinOff,
  IconScreenshot as Screenshot,
  IconStar as Star,
} from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { i18nResolvedLanguage } from "../../i18n";
import { FAVORITE_COLOR, ICON_SIZE, TOOLBAR_ACTION_SIZE, TOOLBAR_CONTROL_HEIGHT } from "../../uiConstants";
import { BottomSheet } from "../common/BottomSheet";
import { toolbarLook } from "../common/toolbarLook";
import { useCompactToolbar } from "../common/useCompactToolbar";
import {
  countActiveFilters,
  describeTimelineFilter,
  isTimelineMedia,
  sameTimelineFilter,
  type TimelineFilter,
} from "./timelineFilter";
import classes from "./TimelineFilterPopover.module.css";
import { isTimelineSortKey, sortDirectionOptions, sortKeyLabel, type TimelineSort } from "./timelineSort";

type Props = Readonly<{
  // The filter on screen and the user's saved default, both fully resolved.
  current: TimelineFilter;
  saved: TimelineFilter;
  onChange: (filter: TimelineFilter) => void;
  // The view's sort: the day view (the default) or one flat grid by size or
  // length. Not part of the saved default, so it has no reset or save.
  sort: TimelineSort;
  onSortChange: (sort: TimelineSort) => void;
  // Which end of the day view comes first (#2712, 1.6.0.34): the one ordering
  // control left, now that the view options no longer carry it.
  order: PhotoOrder;
  onOrderChange: (order: PhotoOrder) => void;
  onReset: () => void;
  onSaveDefault: () => void;
  saving?: boolean;
  // False until the saved default has loaded: there is nothing to compare
  // the view with, or to reset to, before that.
  ready?: boolean;
}>;

function SectionLabel({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Text size="xs" fw={600} c="dimmed">
      {children}
    </Text>
  );
}

// The main timeline's Filter button and popover (issue #2130): the view's sort,
// media type, screenshots and documents to hide, favorites only, and the saved
// default. A media or sort change closes the panel (the view on screen changes
// under it); a switch keeps it open, as those are read while adjusting.
export function TimelineFilterPopover({
  current,
  saved,
  onChange,
  sort,
  onSortChange,
  order,
  onOrderChange,
  onReset,
  onSaveDefault,
  saving = false,
  ready = true,
}: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const compact = useCompactToolbar();
  const active = countActiveFilters(current);
  const isDefault = sameTimelineFilter(current, saved);
  // The controls are frozen while the default saves: the save clears the
  // URL's overrides when it lands, which would drop a change made meanwhile.
  const set = (patch: Partial<TimelineFilter>) => onChange({ ...current, ...patch });
  const activeLabel = active > 0 ? t("timelinefilter.activecount", { count: active }) : undefined;
  const buttonLabel = activeLabel ? `${t("timelinefilter.button")}, ${activeLabel}` : t("timelinefilter.button");
  const [sheetOpened, sheet] = useDisclosure(false);
  // Controlled, not defaultOpened: a media or sort change has to close the
  // panel itself, and closing from the outside goes through `onChange`.
  const [panelOpened, panel] = useDisclosure(false);
  const close = () => {
    panel.close();
    sheet.close();
  };
  const changeMedia = (filter: Partial<TimelineFilter>) => {
    set(filter);
    close();
  };
  const changeSort = (next: TimelineSort) => {
    onSortChange(next);
    close();
  };
  // The day order is the direction of the date sort, so it lives in this panel
  // beside the sort it belongs to (1.6.0.34); the flat sorts own their
  // direction, which the row below swaps in for them.
  const changeOrder = (next: PhotoOrder) => {
    onOrderChange(next);
    close();
  };

  const panelContent = (
    <Stack gap="sm">
      <SectionLabel>{t("timelinefilter.sortlabel")}</SectionLabel>
      <SegmentedControl
        fullWidth
        aria-label={t("timelinefilter.sortlabel")}
        value={sort.key}
        onChange={value => {
          // The options are the three sort keys.
          if (isTimelineSortKey(value)) changeSort({ key: value, descending: sort.descending });
        }}
        disabled={saving}
        data={[
          { value: "date", label: t("timelinefilter.sort.date") },
          { value: "size", label: t("timelinefilter.sort.size") },
          { value: "length", label: t("timelinefilter.sort.length") },
        ]}
      />
      {/* The direction of the sort on screen: the day order when the days are
          on screen, the flat sort's own direction otherwise. */}
      {sort.key === "date" ? (
        <SegmentedControl
          fullWidth
          size="xs"
          aria-label={t("photodisplay.order")}
          value={order}
          onChange={value => {
            // The options below are the two orders.
            if (value === "newest" || value === "oldest") changeOrder(value);
          }}
          disabled={saving}
          data={[
            { value: "newest", label: t("photodisplay.newestFirst") },
            { value: "oldest", label: t("photodisplay.oldestFirst") },
          ]}
        />
      ) : (
        <SegmentedControl
          fullWidth
          size="xs"
          aria-label={sortKeyLabel(sort.key, t)}
          value={sort.descending ? "desc" : "asc"}
          onChange={value => changeSort({ ...sort, descending: value === "desc" })}
          disabled={saving}
          data={sortDirectionOptions(sort, t)}
        />
      )}

      <Divider />
      <SectionLabel>{t("timelinefilter.mediatype")}</SectionLabel>
      <SegmentedControl
        fullWidth
        aria-label={t("timelinefilter.mediatype")}
        value={current.media}
        onChange={value => {
          // The options below are the three media types.
          if (isTimelineMedia(value)) changeMedia({ media: value });
        }}
        disabled={saving}
        data={[
          { value: "all", label: t("mediafilter.all") },
          { value: "photos", label: t("timelinefilter.media.photos") },
          { value: "videos", label: t("timelinefilter.media.videos") },
        ]}
      />

      <SectionLabel>{t("timelinefilter.hide")}</SectionLabel>
      <Switch
        checked={current.hide_screenshots}
        onChange={event => set({ hide_screenshots: event.currentTarget.checked })}
        disabled={saving}
        label={
          <Group gap={6} wrap="nowrap">
            <Screenshot size={16} />
            {t("timelinefilter.screenshots")}
          </Group>
        }
      />
      <Switch
        checked={current.hide_documents}
        onChange={event => set({ hide_documents: event.currentTarget.checked })}
        disabled={saving}
        label={
          <Group gap={6} wrap="nowrap">
            <FileText size={16} color="var(--mantine-color-orange-7)" />
            {t("timelinefilter.documents")}
          </Group>
        }
      />

      <SectionLabel>{t("timelinefilter.showonly")}</SectionLabel>
      <Switch
        checked={current.favorites}
        onChange={event => set({ favorites: event.currentTarget.checked })}
        disabled={saving}
        label={
          <Group gap={6} wrap="nowrap">
            <Star size={16} color={FAVORITE_COLOR} />
            {t("timelinefilter.favorites")}
          </Group>
        }
      />

      <Divider />
      {/* On the default view there is nothing to reset or save: one quiet line says so. */}
      {isDefault ? (
        <Group gap={6} wrap="nowrap" c="dimmed">
          <Check size={16} />
          <Text size="sm">{t("timelinefilter.isdefault")}</Text>
        </Group>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {t("timelinefilter.yourdefault", { summary: describeTimelineFilter(saved, t, i18nResolvedLanguage()) })}
          </Text>
          <Group justify="space-between">
            <Button variant="subtle" size="compact-sm" onClick={onReset} disabled={saving}>
              {t("timelinefilter.reset")}
            </Button>
            <Button size="compact-sm" loading={saving} onClick={onSaveDefault}>
              {t("timelinefilter.save")}
            </Button>
          </Group>
        </>
      )}

      <Divider />
      <SectionLabel>{t("timelinefilter.missingviews")}</SectionLabel>
      <Group gap={6} wrap="wrap">
        <Button
          variant="light"
          color="gray"
          size="compact-xs"
          leftSection={<CalendarOff size={14} />}
          onClick={() => {
            close();
            void navigate({ to: "/notimestamp" });
          }}
        >
          {t("sidemenu.withouttimestamp")}
        </Button>
        <Button
          variant="light"
          color="gray"
          size="compact-xs"
          leftSection={<MapPinOff size={14} />}
          onClick={() => {
            close();
            void navigate({ to: "/nolocation" });
          }}
        >
          {t("sidemenu.withoutlocation")}
        </Button>
        <Button
          variant="light"
          color="gray"
          size="compact-xs"
          leftSection={<AlbumOff size={14} />}
          onClick={() => {
            close();
            void navigate({ to: "/noalbum" });
          }}
        >
          {t("sidemenu.notinalbum")}
        </Button>
        <Button
          variant="light"
          color="gray"
          size="compact-xs"
          leftSection={<Copy size={14} />}
          onClick={() => {
            close();
            void navigate({ to: "/organizing/$tab", params: { tab: "duplicates" } });
          }}
        >
          {t("sidemenu.duplicates")}
        </Button>
        <Button
          variant="light"
          color="gray"
          size="compact-xs"
          leftSection={<Stacks size={14} />}
          onClick={() => {
            close();
            void navigate({ to: "/organizing/$tab", params: { tab: "stacks" } });
          }}
        >
          {t("sidemenu.stacks")}
        </Button>
      </Group>
    </Stack>
  );

  if (compact) {
    // A phone gets the filters in a bottom sheet, as the search page's.
    return (
      <>
        <Indicator label={active} size={16} disabled={active === 0}>
          <ActionIcon
            {...toolbarLook(active > 0)}
            size={TOOLBAR_ACTION_SIZE}
            disabled={!ready}
            aria-label={buttonLabel}
            aria-haspopup="dialog"
            aria-expanded={sheetOpened}
            onClick={sheet.open}
          >
            <Filter size={ICON_SIZE.toolbar} />
          </ActionIcon>
        </Indicator>
        <BottomSheet opened={sheetOpened} onClose={sheet.close} title={t("timelinefilter.title")}>
          <div className={classes.sheetBody}>{panelContent}</div>
        </BottomSheet>
      </>
    );
  }

  return (
    // The dropdown is portaled: trap focus in it and hand it back to the
    // button on close, so keyboard users can reach the controls.
    <Popover
      opened={panelOpened}
      onChange={next => (next ? panel.open() : panel.close())}
      width={320}
      position="bottom-end"
      shadow="md"
      withinPortal
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          {...toolbarLook(active > 0)}
          h={TOOLBAR_CONTROL_HEIGHT}
          leftSection={<Filter size={ICON_SIZE.toolbar} />}
          disabled={!ready}
          onClick={panel.toggle}
          rightSection={
            active > 0 ? (
              <Badge size="sm" circle aria-label={activeLabel}>
                {active}
              </Badge>
            ) : null
          }
        >
          {t("timelinefilter.button")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown aria-label={t("timelinefilter.title")} style={{ maxWidth: "calc(100vw - 2rem)" }}>
        {panelContent}
      </Popover.Dropdown>
    </Popover>
  );
}
