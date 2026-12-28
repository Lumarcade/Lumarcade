// like computeLayout but specific for groups. Could combine them but it might get messy
import type { GroupedImageItem, ImageItem, LaidOutGroup, LaidOutTile, PigSettings } from "./types";
import getMinAspectRatio from "./utils/getMinAspectRatio";

type ComputeLayoutGroupsParams<T extends ImageItem> = {
  imageData: readonly GroupedImageItem<T>[];
  settings: Pick<PigSettings, "gridGap" | "headerSize" | "breakpoint" | "groupGapSm" | "groupGapLg" | "gridLayout">;
  wrapperWidth: number;
  scaleOfImages: number;
};

type Settings = ComputeLayoutGroupsParams<ImageItem>["settings"];

// The compact layout (1.6.0.34): a short day shares its line with the next one while they fit,
// each under its own header, so no width is left empty. The space between two such days, and the
// least width a day takes there so its header fits.
const INLINE_GROUP_GAP = 24;
const INLINE_GROUP_MIN_WIDTH = 170;

// The header's line plus about 10px down to its photos: a day header belongs to the photos under
// it (Google Photos, Immich), with the larger space above it, between days.
function groupTitleHeightFor(settings: Settings, wrapperWidth: number): number {
  const narrow = wrapperWidth < settings.breakpoint;
  if (settings.headerSize === "small") return narrow ? 28 : 30;
  if (settings.headerSize === "normal") return narrow ? 30 : 32;
  return narrow ? 38 : 44;
}

function groupGapFor(settings: Settings, wrapperWidth: number): number {
  const narrow = wrapperWidth < settings.breakpoint;
  if (settings.headerSize === "small") return narrow ? 14 : 18;
  if (settings.headerSize === "normal") return narrow ? 22 : 28;
  return narrow ? settings.groupGapSm : settings.groupGapLg;
}

/** Justified rows of a whole-width day whose first row starts at `top`; returns the rows' height. */
function layOutRows<T extends ImageItem>(
  items: readonly T[],
  top: number,
  wrapperWidth: number,
  minAspectRatio: number,
  tileGap: number,
  out: LaidOutTile<T>[]
): number {
  let row: T[] = [];
  let rowAspectRatio = 0;
  let height = 0;
  items.forEach((image, index) => {
    row.push(image);
    rowAspectRatio += image.aspectRatio;
    // When the row's aspect ratio reaches the minimum, or the images run out, the row is complete.
    if (rowAspectRatio < minAspectRatio && index + 1 < items.length) return;
    const gap = Math.round(tileGap);
    const totalDesiredWidthOfImages = wrapperWidth - gap * (row.length - 1);
    // A last row too short to fill the width keeps the target height instead of growing.
    const rowHeight = Math.round(totalDesiredWidthOfImages / Math.max(rowAspectRatio, minAspectRatio));
    const isFilledRow = rowAspectRatio >= minAspectRatio;
    const roundedWrapperWidth = Math.round(wrapperWidth);
    let translateX = 0;
    const translateY = Math.round(top + height);
    row.forEach((img, rowIndex) => {
      const imageWidth =
        isFilledRow && rowIndex === row.length - 1
          ? Math.max(1, roundedWrapperWidth - translateX)
          : Math.round(rowHeight * img.aspectRatio);
      out.push({ ...img, style: { width: imageWidth, height: rowHeight, translateX, translateY } });
      translateX += imageWidth + gap;
    });
    row = [];
    rowAspectRatio = 0;
    height += rowHeight + gap;
  });
  return height;
}

type DayMetrics = {
  groupTitleHeight: number;
  /** The gap between two days (the tile gap is `tileGap`). */
  dayGap: number;
  /** The gap between two tiles in a row. */
  tileGap: number;
};

/**
 * The compact layout: a short day (its photos fit one line at the target height) takes only the
 * width it needs on a line it shares with the next short days, under its own header.
 */
function layOutCompact<T extends ImageItem>({
  imageData,
  wrapperWidth,
  minAspectRatio,
  metrics,
}: {
  imageData: readonly GroupedImageItem<T>[];
  wrapperWidth: number;
  minAspectRatio: number;
  metrics: DayMetrics;
}): { groups: LaidOutGroup<T>[]; totalHeight: number } {
  const { groupTitleHeight, dayGap, tileGap } = metrics;
  const gap = Math.round(tileGap);
  const targetRowHeight = Math.round(wrapperWidth / minAspectRatio);

  const groups: LaidOutGroup<T>[] = [];
  // The top of the next group's header.
  let top = 0;
  // The open line of short groups: its right edge so far, or null when there is none.
  let lineRight: number | null = null;
  const closeLine = () => {
    if (lineRight === null) return;
    top += groupTitleHeight + targetRowHeight + gap + dayGap;
    lineRight = null;
  };

  imageData.forEach(g => {
    const aspectRatioSum = g.items.reduce((sum, item) => sum + item.aspectRatio, 0);
    const shortWidth = aspectRatioSum * targetRowHeight + gap * (g.items.length - 1);
    if (shortWidth <= wrapperWidth) {
      const width = Math.max(Math.round(shortWidth), INLINE_GROUP_MIN_WIDTH);
      if (lineRight !== null && lineRight + INLINE_GROUP_GAP + width > wrapperWidth) closeLine();
      const left = lineRight === null ? 0 : Math.round(lineRight + INLINE_GROUP_GAP);
      const items: LaidOutTile<T>[] = [];
      let translateX = left;
      const translateY = Math.round(top + groupTitleHeight);
      g.items.forEach(img => {
        const imageWidth = Math.round(targetRowHeight * img.aspectRatio);
        items.push({
          ...img,
          style: { width: imageWidth, height: targetRowHeight, translateX, translateY },
        });
        translateX += imageWidth + gap;
      });
      groups.push({
        ...g,
        groupTranslateY: top,
        groupTranslateX: left,
        width: Math.min(width, Math.round(wrapperWidth) - left),
        items,
        height: groupTitleHeight + targetRowHeight + gap,
      });
      lineRight = left + width;
      return;
    }

    closeLine();
    const items: LaidOutTile<T>[] = [];
    const rowsHeight = layOutRows(g.items, top + groupTitleHeight, wrapperWidth, minAspectRatio, tileGap, items);
    groups.push({ ...g, groupTranslateY: top, items, height: rowsHeight + groupTitleHeight });
    top += groupTitleHeight + rowsHeight + dayGap;
  });
  closeLine();

  return { groups, totalHeight: top - dayGap - tileGap };
}

/**
 * The standard layout: every day on its own whole-width block, so each date sits on the content's
 * left edge and every row of photos against the same margins. The width a short day leaves empty
 * is the price, and it is the date's own space.
 */
function layOutStandard<T extends ImageItem>({
  imageData,
  wrapperWidth,
  minAspectRatio,
  metrics,
}: {
  imageData: readonly GroupedImageItem<T>[];
  wrapperWidth: number;
  minAspectRatio: number;
  metrics: DayMetrics;
}): { groups: LaidOutGroup<T>[]; totalHeight: number } {
  const { groupTitleHeight, dayGap, tileGap } = metrics;
  const groups: LaidOutGroup<T>[] = [];
  let top = 0;
  imageData.forEach(g => {
    const items: LaidOutTile<T>[] = [];
    const rowsHeight = layOutRows(g.items, top + groupTitleHeight, wrapperWidth, minAspectRatio, tileGap, items);
    groups.push({
      ...g,
      groupTranslateY: top,
      groupTranslateX: 0,
      width: wrapperWidth,
      items,
      height: rowsHeight + groupTitleHeight,
    });
    top += groupTitleHeight + rowsHeight + dayGap;
  });
  return { groups, totalHeight: top - dayGap - tileGap };
}

/**
 * Uniform 1:1 square grid with no date headers or day breaks, like a classic album grid.
 * Items stay grouped in the returned structure so lazy day-page loading (`updateGroups`)
 * continues to know which days are visible on screen.
 */
function layOutSquare<T extends ImageItem>({
  imageData,
  wrapperWidth,
  minAspectRatio,
  tileGap,
}: {
  imageData: readonly GroupedImageItem<T>[];
  wrapperWidth: number;
  minAspectRatio: number;
  tileGap: number;
}): { groups: LaidOutGroup<T>[]; totalHeight: number } {
  const columns = Math.max(2, Math.round(minAspectRatio));
  const gap = Math.round(tileGap);
  const tileSize = Math.max(0, Math.floor((wrapperWidth - gap * (columns - 1)) / columns));
  const stride = tileSize + gap;
  const groups: LaidOutGroup<T>[] = [];
  let globalIndex = 0;

  imageData.forEach(g => {
    const items: LaidOutTile<T>[] = [];
    let minY = Number.POSITIVE_INFINITY;
    let maxBottom = 0;
    g.items.forEach(img => {
      const col = globalIndex % columns;
      const row = Math.floor(globalIndex / columns);
      const translateX = col * stride;
      const translateY = row * stride;
      items.push({
        ...img,
        style: { width: tileSize, height: tileSize, translateX, translateY },
      });
      if (translateY < minY) minY = translateY;
      const bottom = translateY + tileSize;
      if (bottom > maxBottom) maxBottom = bottom;
      globalIndex += 1;
    });
    groups.push({
      ...g,
      groupTranslateY: Number.isFinite(minY) ? minY : 0,
      groupTranslateX: 0,
      width: wrapperWidth,
      items,
      height: Number.isFinite(minY) ? Math.max(0, maxBottom - minY) : 0,
    });
  });

  const rows = globalIndex > 0 ? Math.ceil(globalIndex / columns) : 0;
  const totalHeight = rows > 0 ? rows * stride - gap : 0;
  return { groups, totalHeight };
}

export default function computeLayoutGroups<T extends ImageItem>({
  imageData,
  settings,
  wrapperWidth,
  scaleOfImages,
}: ComputeLayoutGroupsParams<T>): { imageData: LaidOutGroup<T>[]; newTotalHeight: number } {
  // The minimum aspect ratio of a row; a lone row at it is the target row height.
  const minAspectRatio = getMinAspectRatio(wrapperWidth, scaleOfImages);
  const metrics: DayMetrics = {
    groupTitleHeight: groupTitleHeightFor(settings, wrapperWidth),
    dayGap: groupGapFor(settings, wrapperWidth),
    tileGap: settings.gridGap,
  };

  // Skip empty groups (and an entry from untyped data whose `items` is unset)
  const days = imageData.filter(g => g.items && g.items.length > 0);

  const { groups, totalHeight } =
    settings.gridLayout === "square"
      ? layOutSquare({ imageData: days, wrapperWidth, minAspectRatio, tileGap: settings.gridGap })
      : settings.gridLayout === "compact"
        ? layOutCompact({ imageData: days, wrapperWidth, minAspectRatio, metrics })
        : layOutStandard({ imageData: days, wrapperWidth, minAspectRatio, metrics });

  // No space below the last image
  return { imageData: groups, newTotalHeight: totalHeight };
}
