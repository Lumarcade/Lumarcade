import { Text } from "@mantine/core";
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
import { useAigcReviewQuery, useNsfwReviewQuery } from "../../api_client/review";
import { useFetchTagsQuery } from "../../api_client/tags/hooks";
import { isPrivateDoor } from "../../util/privateDoor";
import { AlbumSectionHeading } from "./AlbumSection";
import classes from "./AlbumSection.module.css";
import { HubTile } from "./HubTile";
import { OcrDrawerEntry } from "./OcrDrawer";

export function HubCategoriesSection() {
  const { t } = useTranslation();
  const { data: thingsAlbums } = useFetchThingsAlbumsQuery();
  const { data: autoAlbums } = useFetchAutoAlbumsQuery();
  const { data: tags } = useFetchTagsQuery();
  const aigcQuery = useAigcReviewQuery(0.3, "pending", 1);
  const nsfwQuery = useNsfwReviewQuery(0.3, "pending", 1);

  const door = isPrivateDoor();
  const aigcPending = door ? 0 : (aigcQuery.data?.total ?? 0);
  const nsfwPending = door ? 0 : (nsfwQuery.data?.total ?? 0);

  const thingsCount = thingsAlbums?.length ?? 0;
  const tagsCount = tags?.length ?? 0;
  const eventsCount = autoAlbums?.length ?? 0;

  const thingsCover = thingsAlbums?.[0]?.cover_photos[0];
  const tagsCover = tags?.[0]?.cover_photos[0];
  const eventsCover = autoAlbums?.[0]?.photos;

  return (
    <div className={classes.section}>
      <AlbumSectionHeading title={t("hub.categories")} />
      <div className={classes.tileGrid4} data-testid="hub-categories-grid">
        <HubTile to="/videos" icon={IconVideo} label={t("sidemenu.videos")} accent="primary" testId="hub-tile-videos" />
        <HubTile
          to="/screenshots"
          icon={IconScreenshot}
          label={t("sidemenu.screenshots")}
          accent="secondary"
          testId="hub-tile-screenshots"
        />
        <HubTile
          to="/documents"
          icon={IconFileText}
          label={t("sidemenu.documents")}
          accent="info"
          testId="hub-tile-documents"
        />
        <HubTile
          to="/archived"
          icon={IconArchive}
          label={t("sidemenu.archive")}
          accent="neutral"
          testId="hub-tile-archived"
        />
        {door ? (
          <>
            <HubTile
              to="/vault"
              search={{ tool: "ocr" }}
              icon={IconFileText}
              label={t("hub.privateOcr")}
              accent="info"
              testId="hub-private-ocr"
            />
            <HubTile
              to="/vault"
              search={{ tool: "review" }}
              icon={IconRobot}
              label={t("hub.privateReview")}
              accent="warning"
              testId="hub-private-review"
            />
          </>
        ) : (
          <>
            <HubTile
              to="/hidden"
              icon={IconEyeOff}
              label={t("sidemenu.hidden")}
              description={t("explore.hiddenNote")}
              accent="neutral"
              testId="hub-tile-hidden"
            />
            <OcrDrawerEntry />
            <HubTile
              to="/review/aigc"
              icon={IconRobot}
              label={t("contentReview.aigc.entry")}
              description={t("hub.aigcDesc")}
              accent="warning"
              count={aigcPending > 0 ? aigcPending : undefined}
              highlightBadge
              testId="hub-tile-aigc"
            />
            <HubTile
              to="/review/nsfw"
              icon={IconShieldCheck}
              label={t("contentReview.nsfw.entry")}
              description={t("hub.nsfwDesc")}
              accent="danger"
              count={nsfwPending > 0 ? nsfwPending : undefined}
              highlightBadge
              testId="hub-tile-nsfw"
            />
          </>
        )}
      </div>

      <Text className={classes.subSectionLabel}>{t("hub.smartDiscovery")}</Text>
      <div className={classes.smartDiscoveryGrid} data-testid="hub-smart-discovery-grid">
        <HubTile
          to="/album/things"
          icon={IconTags}
          label={t("hub.smart")}
          description={t("explore.thingCount", { count: thingsCount })}
          countLabel={String(thingsCount)}
          accent="primary"
          coverHash={thingsCover?.image_hash}
          isVideo={thingsCover?.video}
          testId="hub-smart-things"
        />
        <HubTile
          to="/album/tags"
          icon={IconTag}
          label={t("tags")}
          description={t("explore.tagCount", { count: tagsCount })}
          countLabel={String(tagsCount)}
          accent="secondary"
          coverHash={tagsCover?.image_hash}
          isVideo={tagsCover?.video}
          testId="hub-smart-tags"
        />
        <HubTile
          to="/album/events"
          icon={IconSettingsAutomation}
          label={t("events")}
          description={t("explore.eventCount", { count: eventsCount })}
          countLabel={String(eventsCount)}
          accent="highlight"
          coverHash={eventsCover?.image_hash}
          isVideo={eventsCover?.video}
          testId="hub-smart-events"
        />
      </div>
    </div>
  );
}
