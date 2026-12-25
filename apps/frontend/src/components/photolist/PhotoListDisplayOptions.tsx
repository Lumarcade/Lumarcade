import { Box, Button, Divider, Group, SegmentedControl, Slider, Stack, Switch, Text } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import type React from "react";
import { useTranslation } from "react-i18next";
import { isPrivateDoor } from "../../util/privateDoor";
import type { ScrubberStyle } from "../scrollscrubber/scrollScrubberTypes";
import { TimelineShowsSection } from "./TimelineShowsSection";
import {
  isGridLayoutPreference,
  isHeaderSize,
  isScrubberStyle,
  type GridLayoutPreference,
  type HeaderSize,
} from "./usePhotoListPreferences";

type Props = Readonly<{
  timelineShows?: React.ComponentProps<typeof TimelineShowsSection>;
  localImageScale: number;
  localTextAlignment: "left" | "right";
  localHeaderSize: HeaderSize;
  localGridLayout: GridLayoutPreference;
  localScrubberStyle: ScrubberStyle;
  onThumbnailSizeChange: (value: number) => void;
  onTextAlignmentChange: (alignment: "left" | "right") => void;
  onHeaderSizeChange: (size: HeaderSize) => void;
  onGridLayoutChange: (layout: GridLayoutPreference) => void;
  onScrubberStyleChange: (style: ScrubberStyle) => void;
}>;

function SectionLabel({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Text size="xs" fw={500} c="dimmed" px="xs" pt="xs">
      {children}
    </Text>
  );
}

/**
 * A photo list's view options: photo size, the days' layout, text alignment, header size and the
 * scroll bar. The page's ⋯ opens them under itself ("View options…", HeaderActionsMenu).
 *
 * The day order (newest or oldest first) is not here any more (1.6.0.34): the timeline's filter
 * owns it, beside the sort it belongs to, so the same thing is not offered from two panels.
 */
export function PhotoListDisplayOptions({
  timelineShows,
  localImageScale,
  localTextAlignment,
  localHeaderSize,
  localGridLayout,
  localScrubberStyle,
  onThumbnailSizeChange,
  onTextAlignmentChange,
  onHeaderSizeChange,
  onGridLayoutChange,
  onScrubberStyleChange,
}: Props) {
  const { t } = useTranslation();
  return (
    <div>
      <Group gap="xs" grow p="xs">
        <Button size="xs" variant="light" onClick={() => onThumbnailSizeChange(Math.max(0.25, localImageScale - 0.25))}>
          {t("hub.zoomIn")}
        </Button>
        <Button size="xs" variant="light" onClick={() => onThumbnailSizeChange(Math.min(3, localImageScale + 0.25))}>
          {t("hub.zoomOut")}
        </Button>
      </Group>
      {!isPrivateDoor() && (
        <Button component={Link} to="/album/places" variant="subtle" fullWidth>
          {t("hub.map")}
        </Button>
      )}
      <SectionLabel>{t("photodisplay.photoSize")}</SectionLabel>
      <Box p="xs">
        <Stack gap={6}>
          <Slider
            mb={20}
            value={localImageScale}
            onChange={onThumbnailSizeChange}
            min={0.25}
            max={3}
            step={0.05}
            aria-label={t("photodisplay.photoSize")}
            marks={[
              { value: 0.5, label: "0.5" },
              { value: 1, label: "1" },
              { value: 2, label: "2" },
            ]}
          />
          <Text size="xs" c="dimmed">
            {t("photodisplay.lowerBigger")}
          </Text>
          <Text size="xs" fw={500}>
            {t("photodisplay.current", { value: localImageScale.toFixed(2) })}
          </Text>
        </Stack>
      </Box>

      <Divider my={4} />

      <SectionLabel>{t("photodisplay.dayLayout")}</SectionLabel>
      <Box p="xs">
        <Stack gap={6}>
          <SegmentedControl
            size="xs"
            fullWidth
            aria-label={t("photodisplay.dayLayout")}
            value={localGridLayout}
            onChange={value => {
              // The options below are the two day layouts.
              if (isGridLayoutPreference(value)) onGridLayoutChange(value);
            }}
            data={[
              { value: "square", label: t("photodisplay.layoutSquare") },
              { value: "compact", label: t("photodisplay.layoutCompact") },
              { value: "standard", label: t("photodisplay.layoutStandard") },
            ]}
          />
          <Text size="xs" c="dimmed">
            {t("photodisplay.layoutHint")}
          </Text>
        </Stack>
      </Box>

      <Divider my={4} />

      {timelineShows && <TimelineShowsSection {...timelineShows} />}
      <SectionLabel>{t("photodisplay.textAlignment")}</SectionLabel>
      <Box p="xs">
        <Switch
          label={t("photodisplay.leftAlign")}
          checked={localTextAlignment === "left"}
          onChange={event => onTextAlignmentChange(event.currentTarget.checked ? "left" : "right")}
          size="sm"
        />
      </Box>

      <Divider my={4} />

      <SectionLabel>{t("photodisplay.headerSize")}</SectionLabel>
      <Box p="xs">
        <SegmentedControl
          size="xs"
          fullWidth
          value={localHeaderSize}
          onChange={value => {
            // The options below are the three header sizes.
            if (isHeaderSize(value)) onHeaderSizeChange(value);
          }}
          data={[
            { value: "large", label: t("photodisplay.large") },
            { value: "normal", label: t("photodisplay.normal") },
            { value: "small", label: t("photodisplay.small") },
          ]}
        />
      </Box>

      <Divider my={4} />

      <SectionLabel>{t("photodisplay.scrubberStyle")}</SectionLabel>
      <Box p="xs">
        <SegmentedControl
          size="xs"
          fullWidth
          value={localScrubberStyle}
          onChange={value => {
            if (isScrubberStyle(value)) onScrubberStyleChange(value);
          }}
          data={[
            { value: "thumb", label: t("photodisplay.scrubberThumb") },
            { value: "density", label: t("photodisplay.scrubberDensity") },
          ]}
        />
      </Box>
    </div>
  );
}
