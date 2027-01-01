import { Photoset } from "@librephotos/api-client";
import { Group, Skeleton, Stack } from "@mantine/core";
import { IconFolder, IconLibrary, IconPhoto, IconStar } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import clsx from "clsx";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  useFetchDateAlbumsQuery,
  useFetchUserAlbumsQuery,
  useFolderCoverQuery,
} from "../../../api_client/albums/hooks";
import { useFetchRecentlyAddedPhotosQuery } from "../../../api_client/photos/hooks/useFetchRecentlyAddedPhotosQuery";
import { useFetchCountStatsQuery } from "../../../api_client/stats/hooks";
import { AlbumSectionHeading, HUB_CARD_WIDTH, SectionEmpty } from "../../../components/album/AlbumSection";
import classes from "../../../components/album/AlbumSection.module.css";
import { HubCategoriesSection } from "../../../components/album/HubCategoriesSection";
import { HubCleanupSection } from "../../../components/album/HubCleanupSection";
import { HubDeferredSection } from "../../../components/album/HubDeferredSection";
import { HubFrequentCard } from "../../../components/album/HubFrequentCard";
import { HubPeopleSection } from "../../../components/album/HubPeopleSection";
import { HubPlacesSection } from "../../../components/album/HubPlacesSection";
import { NewAlbumButton } from "../../../components/album/NewAlbumButton";
import { UserAlbumCard } from "../../../components/album/UserAlbumCard";
import { DeleteUserAlbumModal, RenameUserAlbumModal } from "../../../components/album/UserAlbumModals";
import { useUserAlbumDialogs } from "../../../components/album/useUserAlbumDialogs";
import { ErrorState } from "../../../components/common/ErrorState";
import { useListFailure } from "../../../components/common/useListFailure";
import { PageBody } from "../../../components/PageBody";
import { PageHeader } from "../../../components/PageHeader";
import { ModalAlbumShare } from "../../../components/sharing/ModalAlbumShare";
import { folderProblemText } from "../../../util/folderProblem";

/** How many albums the hub's row holds: one line of up to five on a wide screen; a phone swipes through all of them. */
const HUB_ROW_MAX = 12;

export const Route = createFileRoute("/_protected/album/")({
  component: AlbumExplore,
});

function AlbumExplore() {
  const { t } = useTranslation();
  const albumDialogs = useUserAlbumDialogs();
  const userAlbumsQuery = useFetchUserAlbumsQuery();
  const { data: userAlbums, isLoading: isLoadingUser } = userAlbumsQuery;
  const userAlbumsFailure = useListFailure(userAlbumsQuery);
  const foldersQuery = useFolderCoverQuery();
  const foldersFailure = useListFailure(foldersQuery);
  const folders = foldersQuery.data?.results ?? [];
  const folderCount = foldersQuery.data?.next ? foldersQuery.data.count : folders.length;
  const folderCover = folders.find(folder => folder.cover_photo?.image_hash)?.cover_photo;

  const countStatsQuery = useFetchCountStatsQuery();
  const totalCount = countStatsQuery.data?.num_photos ?? 0;

  const recentQuery = useFetchRecentlyAddedPhotosQuery();
  const allCover = recentQuery.data?.results[0];
  const allCoverHash = allCover?.id ?? folderCover?.image_hash;
  const allCoverIsVideo = allCover ? allCover.type === "video" : folderCover?.video;

  const favoritesQuery = useFetchDateAlbumsQuery({ photosetType: Photoset.FAVORITES });
  const { favoriteCount, favoriteCover } = useMemo(() => {
    const groups = favoritesQuery.data ?? [];
    let count = 0;
    let first: { id: string; isVideo?: boolean } | undefined;
    for (const group of groups) {
      count += group.numberOfItems ?? 0;
      if (!first) {
        const candidate = group.items.find(item => item && !item.isTemp && item.id);
        if (candidate) first = { id: candidate.id, isVideo: candidate.type === "video" };
      }
    }
    return { favoriteCount: count, favoriteCover: first };
  }, [favoritesQuery.data]);

  return (
    <>
      <PageHeader title={t("sidemenu.albums")} />
      {/* 24px from the header block to the first section (its 12px and these), 40px between sections */}
      <PageBody gap={0} pt={12}>
        {/* One left edge for every section */}
        <Stack gap={40}>
          <section>
            <AlbumSectionHeading title={t("hub.frequent")} />
            <div className={classes.frequentGrid} data-testid="hub-frequent-grid">
              <HubFrequentCard
                to="/"
                label={t("hub.all")}
                icon={IconLibrary}
                countLabel={t("hub.itemCount", { count: totalCount })}
                coverHash={allCoverHash}
                isVideo={allCoverIsVideo}
                isLoading={countStatsQuery.isLoading && recentQuery.isLoading}
                testId="hub-frequent-all"
              />
              <HubFrequentCard
                to="/favorites"
                label={t("sidemenu.favorites")}
                icon={IconStar}
                countLabel={t("hub.itemCount", { count: favoriteCount })}
                coverHash={favoriteCover?.id}
                isVideo={favoriteCover?.isVideo}
                isLoading={favoritesQuery.isLoading}
                testId="hub-frequent-favorites"
              />
              <HubFrequentCard
                to="/album/folder"
                label={t("explore.localFolders")}
                icon={IconFolder}
                countLabel={t("explore.folderCount", { count: folderCount })}
                coverHash={folderCover?.image_hash}
                isVideo={folderCover?.video}
                errorText={folderProblemText(t, foldersFailure?.code ?? null)}
                isLoading={foldersQuery.isLoading}
                testId="hub-frequent-folders"
              />
            </div>
            <Stack mt="lg">
              {/* My Albums - compact single-row empty state or aligned grid */}
              <div className={classes.section}>
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <AlbumSectionHeading
                    title={t("sidemenu.myalbums")}
                    summary={t("explore.albumCount", { count: userAlbums?.length ?? 0 })}
                    viewAllLink="/album/user"
                  />
                  <NewAlbumButton existingTitles={userAlbums?.map(album => album.title) ?? []} />
                </Group>

                {isLoadingUser ? (
                  <div className={clsx(classes.hubGrid, classes.hubRow)}>
                    {[1, 2, 3, 4, 5].map(i => (
                      <Skeleton key={i} className={classes.hubSkeleton} radius={12} />
                    ))}
                  </div>
                ) : userAlbumsFailure ? (
                  <ErrorState failure={userAlbumsFailure} compact />
                ) : !userAlbums || userAlbums.length === 0 ? (
                  <div data-testid="hub-my-albums-empty">
                    <SectionEmpty
                      icon={<IconPhoto size={18} stroke={1.6} />}
                      title={t("explore.noAlbums")}
                      description={t("emptystate.useralbums.description")}
                    />
                  </div>
                ) : (
                  <div className={clsx(classes.hubGrid, classes.hubRow)}>
                    {userAlbums.slice(0, HUB_ROW_MAX).map(album => (
                      <UserAlbumCard
                        key={album.id}
                        album={album}
                        size={HUB_CARD_WIDTH}
                        showActions
                        onRename={albumDialogs.rename.open}
                        onShare={albumDialogs.share.open}
                        onDelete={albumDialogs.remove.open}
                      />
                    ))}
                  </div>
                )}
              </div>
            </Stack>
          </section>
          <HubDeferredSection>
            <HubPeopleSection />
          </HubDeferredSection>
          <HubDeferredSection>
            <HubPlacesSection limit={HUB_ROW_MAX} />
          </HubDeferredSection>
          <HubDeferredSection>
            <HubCategoriesSection />
          </HubDeferredSection>
          <HubDeferredSection>
            <HubCleanupSection />
          </HubDeferredSection>
        </Stack>

        <RenameUserAlbumModal
          opened={albumDialogs.rename.opened}
          onClose={albumDialogs.rename.close}
          albumId={albumDialogs.album.id}
          albumTitle={albumDialogs.album.title}
          existingTitles={userAlbums?.map(album => album.title) ?? []}
        />
        {/* Share Modal */}
        <ModalAlbumShare
          isOpen={albumDialogs.share.opened}
          onRequestClose={albumDialogs.share.close}
          albumID={albumDialogs.album.id}
        />
        <DeleteUserAlbumModal
          opened={albumDialogs.remove.opened}
          onClose={albumDialogs.remove.close}
          albumId={albumDialogs.album.id}
          albumTitle={albumDialogs.album.title}
        />
      </PageBody>
    </>
  );
}
