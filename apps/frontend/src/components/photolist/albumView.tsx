import { Media, type DatePhotosGroup, type PhotoOrder, type PigPhoto } from "@librephotos/api-client";
import { NativeSelect, Stack } from "@mantine/core";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { orderDateGroups } from "../../util/photoOrder";
import { formatDateForPhotoGroups, isDatedGroup, type GroupNote } from "../../util/util";

type Kind = "all" | "photos" | "videos";
export function useAlbumView() {
  const [mediaType, setMedia] = useState<Kind>("all");
  const [order, setOrder] = useState<PhotoOrder>();
  return { mediaType, order, setMedia, setOrder };
}
export type AlbumView = ReturnType<typeof useAlbumView>;

export function albumGroups(groups: DatePhotosGroup[], kind: Kind, reverse: boolean) {
  const filtered =
    kind === "all"
      ? groups
      : groups
          .map(group => ({
            ...group,
            items: group.items.filter(item => (item.type === Media.VIDEO) === (kind === "videos")),
          }))
          .filter(group => group.items.length > 0);
  return orderDateGroups(filtered, reverse ? "oldest" : "newest");
}

export function AlbumControls({ view, order }: { view: AlbumView; order: PhotoOrder }) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs" px="xs">
      <NativeSelect
        label={t("hub.sort")}
        value={view.order ?? order}
        data={[
          { value: "newest", label: t("albumsort.newestfirst") },
          { value: "oldest", label: t("albumsort.oldestfirst") },
        ]}
        onChange={event => view.setOrder(event.currentTarget.value === "oldest" ? "oldest" : "newest")}
      />
      <NativeSelect
        label={t("hub.filter")}
        value={view.mediaType}
        data={[
          { value: "all", label: t("hub.all") },
          { value: "photos", label: t("sidemenu.photosOnlyShort") },
          { value: "videos", label: t("sidemenu.videos") },
        ]}
        onChange={event => {
          const value = event.currentTarget.value;
          if (value === "photos" || value === "videos" || value === "all") view.setMedia(value);
        }}
      />
    </Stack>
  );
}

const isDateGroupList = (photoset: DatePhotosGroup[] | PigPhoto[]): photoset is DatePhotosGroup[] =>
  photoset.every(entry => "items" in entry);

export function useGalleryItems(
  source: DatePhotosGroup[] | PigPhoto[],
  sourceFlat: PigPhoto[],
  isAlbum: boolean,
  pagedAlbumView: AlbumView | undefined,
  baseOrder: PhotoOrder,
  groupNote?: GroupNote
) {
  const localView = useAlbumView();
  const albumView = pagedAlbumView ?? localView;

  const reverse = albumView.order !== undefined && albumView.order !== baseOrder;
  const { mediaType: kind } = albumView;
  // Paged albums filter and order on the server so unloaded placeholders keep their offsets.
  const [photoset, idx2hash] = useMemo<[DatePhotosGroup[] | PigPhoto[], PigPhoto[]]>(() => {
    if (!isAlbum || pagedAlbumView || (kind === "all" && !reverse) || !isDateGroupList(source))
      return [source, sourceFlat];
    const groups = albumGroups(source, kind, reverse);
    return [groups, groups.flatMap(group => group.items)];
  }, [isAlbum, pagedAlbumView, source, sourceFlat, kind, reverse]);
  const isDateView = photoset !== idx2hash;
  // Pig re-lays-out the whole grid whenever `imageData` changes identity, so
  // only re-format the date groups when the photoset itself changes.
  const photos = useMemo(
    () => (isDateView && isDateGroupList(photoset) ? formatDateForPhotoGroups(photoset, groupNote) : photoset),
    [isDateView, photoset, groupNote]
  );

  const numDatedDays = useMemo(
    () => (isDateView && isDateGroupList(photoset) ? photoset.filter(isDatedGroup).length : undefined),
    [isDateView, photoset]
  );

  return {
    photoset,
    idx2hash,
    isDateView,
    photos,
    numDatedDays,
    resetFilter: isAlbum && kind !== "all" ? () => albumView.setMedia("all") : undefined,
    controls: isAlbum ? <AlbumControls view={albumView} order={baseOrder} /> : null,
    oldest: isAlbum && albumView.order ? albumView.order === "oldest" : undefined,
  };
}
