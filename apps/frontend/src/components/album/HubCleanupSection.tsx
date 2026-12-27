import { IconCopy, IconFile, IconReport, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { isPrivateDoor } from "../../util/privateDoor";
import { AlbumSectionHeading } from "./AlbumSection";
import classes from "./AlbumSection.module.css";
import { HubLink } from "./HubLink";
import { SwipeCleanupEntry } from "./SwipeCleanup";

export function HubCleanupSection() {
  const { t } = useTranslation();
  const door = isPrivateDoor();
  return (
    <section>
      <AlbumSectionHeading title={t("hub.cleanup")} />
      <div className={classes.hubGrid}>
        {!door && (
          <>
            <div className={classes.swipeTile}>
              <SwipeCleanupEntry />
            </div>
            <div className={classes.swipeTile}>
              <SwipeCleanupEntry blurry />
            </div>
            <HubLink to="/organizing/duplicates" label={t("hub.duplicates")} icon={IconCopy} />
            <HubLink to="/large-files" label={t("hub.large")} icon={IconFile} />
            <HubLink to="/organizing/integrity" label={t("hub.integrity")} icon={IconReport} />
          </>
        )}
        <HubLink to="/deleted" label={t("photos.deleted")} icon={IconTrash} />
      </div>
    </section>
  );
}
