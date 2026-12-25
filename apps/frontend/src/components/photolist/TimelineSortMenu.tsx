import { NativeSelect } from "@mantine/core";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";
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
  return (
    <NativeSelect
      mx="xs"
      label={t("hub.sort")}
      value={OPTIONS.find(option => selected(option.sort))?.label}
      data={OPTIONS.map(option => ({ value: option.label, label: t(option.label) }))}
      onChange={event => {
        const next = OPTIONS.find(option => option.label === event.currentTarget.value);
        if (next) onChange(next.sort);
      }}
    />
  );
}
