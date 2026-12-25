import { Group, Skeleton, Stack, Text } from "@mantine/core";
import {
  IconArchive,
  IconCopy,
  IconEyeOff,
  IconFile,
  IconFileText,
  IconFolder,
  IconLibrary,
  IconReport,
  IconScreenshot,
  IconSettingsAutomation,
  IconStar,
  IconTag,
  IconTags,
  IconTrash,
  IconVideo,
} from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import {
  shownPeople,
  useAllFolderSubfolders,
  useFetchAutoAlbumsQuery,
  useFetchPeopleAlbumsQuery,
  useFetchPlacesAlbumsQuery,
  useFetchThingsAlbumsQuery,
  useFetchUserAlbumsQuery,
} from "../../../api_client/albums/hooks";
import { useFetchTagsQuery } from "../../../api_client/tags/hooks";
import { AlbumSection, AlbumSectionHeading, HUB_CARD_WIDTH } from "../../../components/album/AlbumSection";
import classes from "../../../components/album/AlbumSection.module.css";
import { HubLink } from "../../../components/album/HubLink";
import { HubPeopleRow } from "../../../components/album/HubPeopleRow";
import { NewAlbumButton } from "../../../components/album/NewAlbumButton";
import { OcrDrawerEntry } from "../../../components/album/OcrDrawer";
import { PlacesMapCard } from "../../../components/album/PlacesMapCard";
import { SwipeCleanupEntry } from "../../../components/album/SwipeCleanup";
import { UserAlbumCard } from "../../../components/album/UserAlbumCard";
import { DeleteUserAlbumModal, RenameUserAlbumModal } from "../../../components/album/UserAlbumModals";
import { useUserAlbumDialogs } from "../../../components/album/useUserAlbumDialogs";
import { CollectionCard } from "../../../components/common/CollectionCard";
import { ErrorState } from "../../../components/common/ErrorState";
import { useListFailure } from "../../../components/common/useListFailure";
import { PageBody } from "../../../components/PageBody";
import { PageHeader } from "../../../components/PageHeader";
import { ModalAlbumShare } from "../../../components/sharing/ModalAlbumShare";
import { useEventTitle } from "../../../hooks/useEventTitle";
import { isPrivateDoor } from "../../../util/privateDoor";

/** How many albums the hub's row holds: one line of up to five on a wide screen; a phone swipes through all of them. */
const HUB_ROW_MAX = 12;

export const Route = createFileRoute("/_protected/album/")({
  component: AlbumExplore,
});

function AlbumExplore() {
  const { t } = useTranslation();
  const eventTitle = useEventTitle();

  const albumDialogs = useUserAlbumDialogs();
  // Fetch all album types
  const places = useFetchPlacesAlbumsQuery();
  const peopleQuery = useFetchPeopleAlbumsQuery();
  const { data: peopleAlbums, isLoading: isLoadingPeople } = peopleQuery;
  const peopleFailure = useListFailure(peopleQuery);
  const { data: thingsAlbums, isLoading: isLoadingThings } = useFetchThingsAlbumsQuery();
  const userAlbumsQuery = useFetchUserAlbumsQuery();
  const { data: userAlbums, isLoading: isLoadingUser } = userAlbumsQuery;
  const userAlbumsFailure = useListFailure(userAlbumsQuery);
  // Every page of them, so the card counts all top-level folders, not the first 100
  const { subfolders: folders, isLoading: isLoadingFolders, query: foldersQuery } = useAllFolderSubfolders();
  const foldersFailure = useListFailure(foldersQuery);
  const { data: autoAlbums, isLoading: isLoadingAuto } = useFetchAutoAlbumsQuery();
  const { data: tags, isLoading: isLoadingTags } = useFetchTagsQuery();
  // Transform albums to AlbumPreview format
  const thingsPreview = (thingsAlbums ?? []).map(album => ({
    id: album.id,
    title: album.title,
    photoCount: album.photo_count,
    coverUrl: album.cover_photos[0]?.image_hash,
    isVideo: album.cover_photos[0]?.video,
    linkTo: `/album/things/${album.id}`,
  }));

  // Each folder's newest photo, so the Folders card is a collage like the others
  const foldersPreview = folders.map(folder => ({
    id: folder.path,
    title: folder.name,
    photoCount: folder.photo_count,
    coverUrl: folder.cover_photo?.image_hash,
    isVideo: folder.cover_photo?.video,
    linkTo: `/album/folder/${encodeURIComponent(folder.path)}`,
  }));

  const tagsPreview = (tags ?? []).map(tag => ({
    id: tag.id,
    title: tag.name,
    photoCount: tag.photo_count,
    coverUrl: tag.cover_photos[0]?.image_hash,
    isVideo: tag.cover_photos[0]?.video,
    linkTo: `/album/tags/${tag.id}`,
  }));

  const autoAlbumsPreview = (autoAlbums ?? []).map(album => ({
    id: album.id,
    title: eventTitle(album),
    photoCount: album.photo_count,
    coverUrl: album.photos?.image_hash,
    isVideo: album.photos?.video,
    linkTo: `/album/events/${album.id}`,
  }));

  const door = isPrivateDoor();
  const categoryItems = getCategoryItems(t, door);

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
                isLoading={isLoadingFolders}
                error={foldersFailure}
                count={folders.length}
                countLabel={t("explore.folderCount", { count: folders.length })}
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
          {/* People: the People page's portrait cards, in one row */}
          <HubPeopleRow
            people={peopleAlbums && shownPeople(peopleAlbums)}
            isLoading={isLoadingPeople}
            error={peopleFailure}
          />

          <section>
            <AlbumSectionHeading title={t("sidemenu.places")} viewAllLink="/album/places" />
            <div className={clsx(classes.hubGrid, classes.hubRow)}>
              <PlacesMapCard />
              {places.data?.slice(0, HUB_ROW_MAX).map(place => (
                <CollectionCard
                  key={place.id}
                  title={place.title}
                  size={HUB_CARD_WIDTH}
                  covers={place.cover_photos.slice(0, 1)}
                  meta={t("numberofphotos", { number: place.photo_count, count: place.photo_count })}
                  renderLink={props => <Link {...props} to="/album/places/$id" params={{ id: String(place.id) }} />}
                />
              ))}
            </div>
          </section>
          <div className={classes.section}>
            <AlbumSectionHeading title={t("hub.categories")} />
            <div className={classes.hubGrid}>
              <HubLink to="/videos" icon={IconVideo} label={t("sidemenu.videos")} />
              {categoryItems.map(item => (
                <HubLink key={item.to} {...item} />
              ))}
              {!door && <OcrDrawerEntry />}
              <AlbumSection
                title={t("hub.smart")}
                icon={<IconTags size={20} stroke={1.5} />}
                albums={thingsPreview}
                viewAllLink="/album/things"
                isLoading={isLoadingThings}
                count={thingsAlbums?.length}
                countLabel={t("explore.thingCount", { count: thingsAlbums?.length ?? 0 })}
                variant="card"
              />
              <AlbumSection
                title={t("tags")}
                icon={<IconTag size={20} stroke={1.5} />}
                albums={tagsPreview}
                viewAllLink="/album/tags"
                isLoading={isLoadingTags}
                count={tags?.length}
                countLabel={t("explore.tagCount", { count: tags?.length ?? 0 })}
                variant="card"
              />

              <AlbumSection
                title={t("events")}
                icon={<IconSettingsAutomation size={20} stroke={1.5} />}
                albums={autoAlbumsPreview}
                viewAllLink="/album/events"
                isLoading={isLoadingAuto}
                count={autoAlbums?.length}
                countLabel={t("explore.eventCount", { count: autoAlbums?.length ?? 0 })}
                variant="card"
              />
            </div>
          </div>

          <section>
            <AlbumSectionHeading title={t("hub.cleanup")} />
            <div className={classes.hubGrid}>
              {!door && (
                <>
                  <div className={classes.swipeTile}>
                    <SwipeCleanupEntry />
                  </div>
                  <HubLink to="/organizing/duplicates" label={t("hub.duplicates")} icon={IconCopy} />
                  <HubLink to="/large-files" label={t("hub.large")} icon={IconFile} />
                  <HubLink to="/organizing/integrity" label={t("hub.integrity")} icon={IconReport} />
                </>
              )}
              <HubLink to="/deleted" label={t("photos.deleted")} icon={IconTrash} />
            </div>
          </section>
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

function getCategoryItems(t: ReturnType<typeof useTranslation>["t"], door: boolean) {
  return [
    { to: "/screenshots", label: t("sidemenu.screenshots"), icon: IconScreenshot, note: undefined },
    { to: "/documents", label: t("sidemenu.documents"), icon: IconFileText, note: undefined },
    { to: "/archived", label: t("sidemenu.archive"), icon: IconArchive, note: undefined },
    ...(!door ? [{ to: "/hidden", label: t("sidemenu.hidden"), icon: IconEyeOff, note: t("explore.hiddenNote") }] : []),
  ];
}
