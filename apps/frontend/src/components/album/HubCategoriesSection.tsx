import {
  IconArchive,
  IconEyeOff,
  IconFileText,
  IconRobot,
  IconScreenshot,
  IconSettingsAutomation,
  IconShieldCheck,
  IconTag,
  IconTags,
  IconVideo,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useFetchAutoAlbumsQuery, useFetchThingsAlbumsQuery } from "../../api_client/albums/hooks";
import { useFetchTagsQuery } from "../../api_client/tags/hooks";
import { useEventTitle } from "../../hooks/useEventTitle";
import { isPrivateDoor } from "../../util/privateDoor";
import { AlbumSection, AlbumSectionHeading } from "./AlbumSection";
import classes from "./AlbumSection.module.css";
import { HubLink } from "./HubLink";
import { OcrDrawerEntry } from "./OcrDrawer";

export function HubCategoriesSection() {
  const { t } = useTranslation();
  const eventTitle = useEventTitle();
  const { data: thingsAlbums, isLoading: isLoadingThings } = useFetchThingsAlbumsQuery();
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
    <div className={classes.section}>
      <AlbumSectionHeading title={t("hub.categories")} />
      <div className={classes.hubGrid}>
        <HubLink to="/videos" icon={IconVideo} label={t("sidemenu.videos")} />
        {categoryItems.map(item => (
          <HubLink key={item.to} {...item} />
        ))}
        {!door && <OcrDrawerEntry />}
        {!door && <HubLink to="/review/aigc" icon={IconRobot} label={t("contentReview.aigc.entry")} />}
        {!door && <HubLink to="/review/nsfw" icon={IconShieldCheck} label={t("contentReview.nsfw.entry")} />}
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
