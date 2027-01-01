import { Skeleton, Text } from "@mantine/core";
import { IconChevronRight, IconMapPin } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import { useFetchPlacesAlbumsQuery } from "../../api_client/albums/hooks";
import { CollectionCard } from "../common/CollectionCard";
import { AlbumSectionHeading, HUB_CARD_WIDTH } from "./AlbumSection";
import classes from "./AlbumSection.module.css";
import { PlacesMapCard } from "./PlacesMapCard";

export function HubPlacesSection({ limit }: { limit: number }) {
  const { t } = useTranslation();
  const places = useFetchPlacesAlbumsQuery();
  const hasPlaces = (places.data?.length ?? 0) > 0;

  return (
    <section>
      <AlbumSectionHeading
        title={t("sidemenu.places")}
        summary={hasPlaces ? t("explore.placeCount", { count: places.data?.length ?? 0 }) : undefined}
        viewAllLink={hasPlaces ? "/album/places" : undefined}
      />
      {places.isLoading ? (
        <Skeleton height={56} radius={12} />
      ) : !hasPlaces ? (
        <Link to="/album/places" className={classes.compactEntryRow} data-testid="hub-places-empty-entry">
          <span className={classes.compactEntryIcon} aria-hidden>
            <IconMapPin size={18} stroke={1.6} />
          </span>
          <span className={classes.compactEntryText}>
            <Text size="sm" fw={500} lineClamp={1}>
              {t("hub.placesEmptyTitle")}
            </Text>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {t("hub.placesEmptyDesc")}
            </Text>
          </span>
          <IconChevronRight size={16} className={classes.compactEntryChevron} aria-hidden />
        </Link>
      ) : (
        <div className={clsx(classes.hubGrid, classes.hubRow)}>
          <PlacesMapCard />
          {places.data?.slice(0, limit).map(place => (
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
      )}
    </section>
  );
}
