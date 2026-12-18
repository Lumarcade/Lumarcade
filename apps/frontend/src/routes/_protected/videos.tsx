import { Photoset } from "@librephotos/api-client";
import type { BulkPhotoQuery } from "@librephotos/api-client";
import { IconVideo as Video } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useDateAlbumDayPages, useFetchDateAlbumsQuery } from "../../api_client/albums/hooks";
import { useSearchPhotosQuery } from "../../api_client/search/hooks";
import { usePhotoOrder } from "../../api_client/user/hooks/usePhotoOrder";
import { useListFailure } from "../../components/common/useListFailure";
import { DurationChips } from "../../components/photolist/DurationChips";
import { PhotoListView } from "../../components/photolist/PhotoListView";
import type { EmptyStateConfig } from "../../components/photolist/PhotoListView";
import { withPhotoSearch } from "../../components/photolist/photoSearch";
import { isSizeSort } from "../../components/photolist/photoSort";
import { PhotoSortMenu } from "../../components/photolist/PhotoSortMenu";
import { useGroupedPhotos } from "../../components/photolist/useGroupedPhotos";
import { usePhotoSort } from "../../components/photolist/usePhotoSort";
import { useScanEmptyStateAction } from "../../components/photolist/useScanEmptyStateAction";
import { STORAGE_KEYS } from "../../util/storage";

const VIDEOS_BY_DAY: BulkPhotoQuery = { video: true };
const VIDEOS_BY_SIZE: BulkPhotoQuery = { ...VIDEOS_BY_DAY, show_all_stack_photos: true };

type VideosSearch = { minDuration?: number };

function validateVideosSearch(search: Record<string, unknown>): VideosSearch {
  const raw = search.minDuration;
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? { minDuration: parsed } : {};
}

export const Route = createFileRoute("/_protected/videos")({
  component: OnlyVideos,
  validateSearch: withPhotoSearch(validateVideosSearch),
});

function OnlyVideos() {
  const { t } = useTranslation();
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  // 时长筛选（1.6.0.73）：0 表示不限，其余是秒数。
  const minSeconds = search.minDuration ?? 0;
  const setMinSeconds = (next: number) => {
    void navigate({
      search: prev => ({ ...prev, minDuration: next > 0 ? next : undefined }),
      replace: true,
    });
  };
  const { order: photoOrder } = usePhotoOrder();
  const photoSort = usePhotoSort(STORAGE_KEYS.photoSortVideos, photoOrder);
  const { sort } = photoSort;
  const sizeSort = isSizeSort(sort);

  const photosQuery = useFetchDateAlbumsQuery(
    {
      photosetType: Photoset.VIDEOS,
      order: sort === "oldest" ? "oldest" : "newest",
      minVideoSeconds: minSeconds === 0 ? undefined : minSeconds,
    },
    { skip: sizeSort }
  );
  const sizeQuery = useSearchPhotosQuery("", "videos", { min_video_seconds: minSeconds || undefined }, sort, {
    sizeSortWithoutTerm: true,
  });
  const { data: photosGroupedByDate, isLoading } = photosQuery;
  const listFailure = useListFailure(sizeSort ? sizeQuery : photosQuery);

  const { groups, photosFlat } = useGroupedPhotos(photosGroupedByDate);
  const flat = sizeSort ? (sizeQuery.data?.photosFlat ?? []) : photosFlat;

  const getAlbums = useDateAlbumDayPages(
    {
      photosetType: Photoset.VIDEOS,
      order: sort === "oldest" ? "oldest" : "newest",
      minVideoSeconds: minSeconds === 0 ? undefined : minSeconds,
    },
    { skip: sizeSort }
  );

  const emptyAction = useScanEmptyStateAction(t("emptystate.videos.description"), flat.length === 0, "videos");
  const emptyStateConfig: EmptyStateConfig = useMemo(
    () => ({
      icon: <Video size={40} />,
      title: t("emptystate.videos.title"),
      ...emptyAction,
    }),
    [t, emptyAction]
  );

  return (
    <PhotoListView
      title={t("photos.videos")}
      loading={sizeSort ? sizeQuery.isPending : isLoading}
      photoset={sizeSort ? flat : groups}
      updateGroups={sizeSort ? undefined : getAlbums}
      idx2hash={flat}
      selectable
      emptyStateConfig={emptyStateConfig}
      error={listFailure}
      photosetQuery={{
        ...(sizeSort ? VIDEOS_BY_SIZE : VIDEOS_BY_DAY),
        ...(minSeconds ? { min_video_seconds: minSeconds } : {}),
      }}
      sort={sort}
      sortTotal={sizeSort ? sizeQuery.data?.count : undefined}
      headerActions={
        flat.length > 0 ? (
          <PhotoSortMenu
            sort={sort}
            onChange={photoSort.setSort}
            onReset={photoSort.explicit ? photoSort.reset : undefined}
          />
        ) : undefined
      }
      filterBar={<DurationChips value={minSeconds} onChange={setMinSeconds} />}
    />
  );
}
