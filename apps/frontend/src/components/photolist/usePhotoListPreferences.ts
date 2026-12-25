import type { PhotoOrder, User } from "@librephotos/api-client";
import { useDebouncedCallback } from "@mantine/hooks";
import { z } from "zod";
import { useRefreshUserSelfDetails, useUpdateUserMutation } from "../../api_client/user/hooks";
import { useSetPhotoOrderMutation } from "../../api_client/user/hooks/usePhotoOrder";
import { useServerDraft } from "../../hooks/useServerDraft";
import { plainDataEqual } from "../../util/helpers";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";
import { ScrubberStyle } from "../scrollscrubber/scrollScrubberTypes";

export type HeaderSize = "large" | "normal" | "small";

export const isHeaderSize = (value: string): value is HeaderSize =>
  value === "large" || value === "normal" || value === "small";

export const isScrubberStyle = (value: string): value is ScrubberStyle => ScrubberStyle.safeParse(value).success;

export type GridLayoutPreference = "standard" | "compact" | "square";

export const isGridLayoutPreference = (value: string): value is GridLayoutPreference =>
  value === "standard" || value === "compact" || value === "square";

type DisplayPreferences = {
  image_scale: number;
  text_alignment: "left" | "right";
  header_size: HeaderSize;
  grid_layout: GridLayoutPreference;
  scrubber_style: ScrubberStyle;
};

const changedPreferences = (stored: DisplayPreferences, next: DisplayPreferences): Partial<DisplayPreferences> => ({
  ...(next.image_scale !== stored.image_scale && { image_scale: next.image_scale }),
  ...(next.text_alignment !== stored.text_alignment && { text_alignment: next.text_alignment }),
  ...(next.header_size !== stored.header_size && { header_size: next.header_size }),
  ...(next.grid_layout !== stored.grid_layout && { grid_layout: next.grid_layout }),
  ...(next.scrubber_style !== stored.scrubber_style && { scrubber_style: next.scrubber_style }),
});

type PreferenceFields = Pick<
  User,
  "id" | "image_scale" | "text_alignment" | "header_size" | "grid_layout" | "scrubber_style"
> &
  Partial<Pick<User, "photo_order">>;

// The display preferences of a photo list (thumbnail size, text alignment, header size, day
// layout, scroll scrubber style). The menu shows a change at once, as a draft that a fetch of the
// profile leaves alone; the profile is saved after a pause, and a refused save shows the stored
// values again.
// The photo order (#2712) is not edited here any more (1.6.0.34): the timeline's filter owns it,
// where the rest of the ordering lives. It is saved at once, from there, and every list reads it
// from the cached user.
export const usePhotoListPreferences = (userSelfDetails: PreferenceFields | undefined) => {
  // Silent: the debounced grid preference saves would otherwise pop an "Update user" toast.
  const updateUser = useUpdateUserMutation({ silent: true });
  const refreshUser = useRefreshUserSelfDetails();
  const setPhotoOrder = useSetPhotoOrderMutation();
  const userId = userSelfDetails?.id;

  const [layout, saveLayout] = useStoredState(
    STORAGE_KEYS.gridLayout,
    z.object({ owner: z.number(), value: z.enum(["square", "compact", "standard"]) }).nullable(),
    null
  );
  const stored: DisplayPreferences = {
    image_scale: userSelfDetails?.image_scale ?? 1,
    text_alignment: userSelfDetails?.text_alignment ?? "left",
    header_size: userSelfDetails?.header_size ?? "normal",
    // 1.6.0.34; an older server does not send it, and its lists are compact.
    grid_layout: userSelfDetails?.grid_layout ?? "square",
    // An older server does not send it.
    scrubber_style: userSelfDetails?.scrubber_style ?? "thumb",
  };

  // Only the changed preferences are sent: echoing the whole profile back sent the avatar URL,
  // which the backend rejects as "not a file" (#2153).
  const draft = useServerDraft(stored, {
    save: (preferences, storedNow) =>
      userId
        ? updateUser.mutateAsync({ id: userId, ...changedPreferences(storedNow, preferences) }).then(
            () => true,
            () => false
          )
        : Promise.resolve(false),
    isEqual: plainDataEqual,
    refreshAfterTimeout: refreshUser,
  });
  // Changes made within one pause are saved together.
  const flush = useDebouncedCallback(() => void draft.commit(), 500);
  const change = (patch: Partial<DisplayPreferences>) => {
    draft.update(current => ({ ...current, ...patch }));
    flush();
  };

  const handlePhotoOrderChange = (order: PhotoOrder) => {
    if (userId) setPhotoOrder.mutate({ order });
  };

  return {
    localImageScale: draft.value.image_scale,
    localTextAlignment: draft.value.text_alignment,
    localHeaderSize: draft.value.header_size,
    localGridLayout: layout && layout.owner === userId ? layout.value : draft.value.grid_layout,
    localScrubberStyle: draft.value.scrubber_style,
    // An older server does not send it, and its lists are newest first.
    photoOrder: userSelfDetails?.photo_order ?? "newest",
    handlePhotoOrderChange,
    handleThumbnailSizeChange: (value: number) => change({ image_scale: value }),
    handleTextAlignmentChange: (alignment: "left" | "right") => change({ text_alignment: alignment }),
    handleHeaderSizeChange: (size: HeaderSize) => change({ header_size: size }),
    handleGridLayoutChange: (next: GridLayoutPreference) => {
      if (userId) saveLayout(() => ({ owner: userId, value: next }));
      change({ grid_layout: next });
    },
    handleScrubberStyleChange: (style: ScrubberStyle) => change({ scrubber_style: style }),
  };
};
