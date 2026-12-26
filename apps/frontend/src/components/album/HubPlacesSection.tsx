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
  return (
    <section>
      <AlbumSectionHeading title={t("sidemenu.places")} viewAllLink="/album/places" />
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
    </section>
  );
}
