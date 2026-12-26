import { Group, Skeleton, Stack, Text } from "@mantine/core";
import { IconFolder, IconLibrary, IconStar } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import { useFetchUserAlbumsQuery, useFolderCoverQuery } from "../../../api_client/albums/hooks";
import { AlbumSection, AlbumSectionHeading, HUB_CARD_WIDTH } from "../../../components/album/AlbumSection";
import classes from "../../../components/album/AlbumSection.module.css";
import { HubCategoriesSection } from "../../../components/album/HubCategoriesSection";
import { HubCleanupSection } from "../../../components/album/HubCleanupSection";
import { HubDeferredSection } from "../../../components/album/HubDeferredSection";
import { HubLink } from "../../../components/album/HubLink";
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

  // Each folder's newest photo, so the Folders card is a collage like the others
  const foldersPreview = folders.map(folder => ({
    id: folder.path,
    title: folder.name,
    photoCount: folder.photo_count,
    coverUrl: folder.cover_photo?.image_hash,
    isVideo: folder.cover_photo?.video,
    linkTo: `/album/folder/${encodeURIComponent(folder.path)}`,
  }));

  return (
    <>
      <PageHeader title={t("sidemenu.albums")} />
      {/* 24px from the header block to the first section (its 12px and these), 40px between sections */}
      <PageBody gap={0} pt={12}>
        {/* One left edge for every section */}
        <Stack gap={40}>
          <section>
            <AlbumSectionHeading title={t("hub.frequent")} />
            <div className={classes.hubGrid}>
              <HubLink to="/" label={t("hub.all")} icon={IconLibrary} />
              <HubLink to="/favorites" label={t("sidemenu.favorites")} icon={IconStar} />
              <AlbumSection
                title={t("explore.localFolders")}
                icon={<IconFolder size={20} stroke={1.5} />}
                albums={foldersPreview}
                viewAllLink="/album/folder"
                isLoading={foldersQuery.isLoading}
                error={foldersFailure}
                count={folderCount}
                countLabel={t("explore.folderCount", { count: folderCount })}
                variant="card"
              />
            </div>
            <Stack mt="lg">
              {/* My Albums - using UserAlbumCard component + NewAlbumButton */}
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
                  <div className={classes.emptyState}>
                    <Stack gap={4} align="center">
                      <Text c="dimmed">{t("explore.noAlbums")}</Text>
                      {/* How to make one: there is no "new album" button */}
                      <Text c="dimmed" size="sm" ta="center">
                        {t("emptystate.useralbums.description")}
                      </Text>
                    </Stack>
                  </div>
                ) : (
                  // The same grid as the Collections under it, first line only: one card width on the hub
                  // (a phone scrolls the row sideways through more of them)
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
