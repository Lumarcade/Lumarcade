import { ActionIcon, Button, Indicator, NumberInput, Popover, SegmentedControl, Stack, Tooltip } from "@mantine/core";
import { useDebouncedCallback, useDisclosure, useMediaQuery } from "@mantine/hooks";
import { IconFilter } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SHEET_QUERY } from "../../theme/menuTheme";
import { ICON_SIZE, TOOLBAR_ACTION_SIZE, TOOLBAR_CONTROL_HEIGHT } from "../../uiConstants";
import { BottomSheet } from "../common/BottomSheet";
import { toolbarLook } from "../common/toolbarLook";
import { useCompactToolbar } from "../common/useCompactToolbar";
import { isPeopleFiltered, type PeopleFilterValue } from "./peopleFilterState";

type Props = Readonly<{
  value: PeopleFilterValue;
  onChange: (next: PeopleFilterValue) => void;
}>;

const TYPING_PAUSE_MS = 400;

function MinPhotosInput({ value, onChange }: Props) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<number | string>(value.minPhotos ?? "");
  const commit = useDebouncedCallback((next: number | string) => {
    const minPhotos = typeof next === "number" && next > 1 ? next : undefined;
    onChange({ ...value, minPhotos });
  }, TYPING_PAUSE_MS);
  return (
    <NumberInput
      label={t("personalbum.minphotos")}
      value={typed}
      min={1}
      allowDecimal={false}
      allowNegative={false}
      onChange={next => {
        setTyped(next);
        commit(next);
      }}
    />
  );
}

function FilterTarget({ active }: Readonly<{ active: boolean }>) {
  const { t } = useTranslation();
  const compact = useCompactToolbar();
  const label = t("personalbum.filter");
  if (compact) {
    return (
      <Indicator size={8} disabled={!active}>
        <Popover.Target>
          <Tooltip label={label} position="bottom">
            <ActionIcon {...toolbarLook(active)} size={TOOLBAR_ACTION_SIZE} aria-label={label}>
              <IconFilter size={ICON_SIZE.toolbar} />
            </ActionIcon>
          </Tooltip>
        </Popover.Target>
      </Indicator>
    );
  }
  return (
    <Popover.Target>
      <Button {...toolbarLook(active)} h={TOOLBAR_CONTROL_HEIGHT} leftSection={<IconFilter size={18} />}>
        {label}
      </Button>
    </Popover.Target>
  );
}

export function PeopleFilter({ value, onChange }: Props) {
  const { t } = useTranslation();
  const phone = useMediaQuery(SHEET_QUERY);
  const [opened, sheet] = useDisclosure(false);
  const controls = (
    <Stack gap="sm">
      <SegmentedControl
        fullWidth
        value={value.hidden ? "hidden" : "shown"}
        onChange={next => onChange({ ...value, hidden: next === "hidden" })}
        data={[
          { value: "shown", label: t("personalbum.filtershown") },
          { value: "hidden", label: t("personalbum.filterhidden") },
        ]}
      />
      <MinPhotosInput value={value} onChange={onChange} />
    </Stack>
  );
  if (phone)
    return (
      <>
        <Indicator size={8} disabled={!isPeopleFiltered(value)}>
          <ActionIcon
            {...toolbarLook(isPeopleFiltered(value))}
            size={TOOLBAR_ACTION_SIZE}
            aria-label={t("personalbum.filter")}
            onClick={sheet.open}
          >
            <IconFilter size={ICON_SIZE.toolbar} />
          </ActionIcon>
        </Indicator>
        <BottomSheet title={t("personalbum.filter")} opened={opened} onClose={sheet.close}>
          <Stack p="md">{controls}</Stack>
        </BottomSheet>
      </>
    );
  return (
    <Popover position="bottom-end" shadow="md" width={240}>
      <FilterTarget active={isPeopleFiltered(value)} />
      <Popover.Dropdown>{controls}</Popover.Dropdown>
    </Popover>
  );
}
