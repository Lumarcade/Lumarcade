import { Menu } from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";
import { ICON_SIZE } from "../../uiConstants";
import { SortMenuTarget } from "../common/SortMenuTarget";
import type { TimelineSort } from "./timelineSort";

const OPTIONS: readonly { sort: TimelineSort; label: ParseKeys }[] = [
  { sort: { key: "date", descending: true }, label: "albumsort.newestfirst" },
  { sort: { key: "date", descending: false }, label: "albumsort.oldestfirst" },
  { sort: { key: "size", descending: true }, label: "timelinefilter.sort.largest" },
  { sort: { key: "size", descending: false }, label: "timelinefilter.sort.smallest" },
  { sort: { key: "length", descending: true }, label: "timelinefilter.sort.longest" },
  { sort: { key: "length", descending: false }, label: "timelinefilter.sort.shortest" },
];

export function TimelineSortMenu({
  sort,
  onChange,
}: Readonly<{ sort: TimelineSort; onChange: (next: TimelineSort) => void }>) {
  const { t } = useTranslation();
  const selected = (option: TimelineSort) => option.key === sort.key && option.descending === sort.descending;
  const current = OPTIONS.find(option => selected(option.sort));
  const label = t("albumsort.button", { key: current ? t(current.label) : t("timelinefilter.sort.date") });
  return (
    <Menu position="bottom-end" shadow="md">
      <SortMenuTarget name={label} label={label} active={sort.key !== "date"} />
      <Menu.Dropdown>
        {OPTIONS.map(option => (
          <Menu.RadioItem
            key={option.label}
            value={option.label}
            checked={selected(option.sort)}
            onChange={() => onChange(option.sort)}
            checkIcon={<IconCheck size={ICON_SIZE.inline} />}
            closeMenuOnClick
          >
            {t(option.label)}
          </Menu.RadioItem>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
