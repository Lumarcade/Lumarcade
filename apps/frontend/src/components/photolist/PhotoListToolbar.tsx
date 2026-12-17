import { Group } from "@mantine/core";
import React from "react";
import { useTranslation } from "react-i18next";
import { HeaderActionsMenu } from "./HeaderActionsMenu";
import { MediaTypeSelector } from "./MediaTypeSelector";
import { PhotoListDisplayOptions } from "./PhotoListDisplayOptions";
import { SelectModeButton } from "./SelectModeButton";
import type { TimelineShowsSection } from "./TimelineShowsSection";
import type { usePhotoListPreferences } from "./usePhotoListPreferences";
import { ViewOptionsContext } from "./viewOptionsContext";

type Props = Readonly<{
  headerActions?: React.ReactNode;
  /** The page's ⋯ (PhotoListView's `headerMenu`, a HeaderActionsMenu), always last. */
  headerMenu?: React.ReactNode;
  /**
   * The list's own controls can show: the photos are loaded and the view is not read-only
   * (`isPublic`). headerActions show either way.
   */
  listControls: boolean;
  hasPhotos: boolean;
  /** The page filters by media type (PhotoListView's `mediaType` is set). */
  mediaFilter: boolean;
  preferences: ReturnType<typeof usePhotoListPreferences>;
  /** The Select button (#2240), on a list whose photos can be selected. */
  selectMode?: React.ComponentProps<typeof SelectModeButton>;
}>;

function DisplayOptions({ preferences }: Readonly<Pick<Props, "preferences">>) {
  return (
    <PhotoListDisplayOptions
      localImageScale={preferences.localImageScale}
      localTextAlignment={preferences.localTextAlignment}
      localHeaderSize={preferences.localHeaderSize}
      localGridLayout={preferences.localGridLayout}
      localScrubberStyle={preferences.localScrubberStyle}
      onThumbnailSizeChange={preferences.handleThumbnailSizeChange}
      onTextAlignmentChange={preferences.handleTextAlignmentChange}
      onHeaderSizeChange={preferences.handleHeaderSizeChange}
      onGridLayoutChange={preferences.handleGridLayoutChange}
      onScrubberStyleChange={preferences.handleScrubberStyleChange}
    />
  );
}

export function PhotoListToolbar({
  headerActions,
  headerMenu,
  listControls,
  hasPhotos,
  mediaFilter,
  preferences,
  selectMode,
}: Props) {
  const { t } = useTranslation();
  const withPhotos = listControls && hasPhotos;

  const viewOptions = withPhotos || timelineShows !== undefined;

  if (!headerActions && !headerMenu && !viewOptions && !(listControls && mediaFilter)) return null;

  return (
    <Group gap={4} wrap="nowrap">
      {/* The media-type filter stays visible even when the current
          filter yields no photos, so the user is never trapped. */}
      {listControls && mediaFilter && <MediaTypeSelector />}
      {headerActions}
      {withPhotos && selectMode && <SelectModeButton {...selectMode} />}
      <ViewOptionsContext value={withPhotos ? <DisplayOptions preferences={preferences} /> : null}>
        {headerMenu ?? <HeaderActionsMenu label={t("photodisplay.more")} />}
      </ViewOptionsContext>
    </Group>
  );
}
