import { IconCopy, IconFile, IconPhotoEdit, IconReport, IconSwipe, IconTrash, IconWand } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useTrashCountQuery } from "../../api_client/photos/hooks/useTrashCountQuery";
import { isPrivateDoor } from "../../util/privateDoor";
import { AlbumSectionHeading } from "./AlbumSection";
import classes from "./AlbumSection.module.css";
import { HubTile } from "./HubTile";
import { SwipeCleanupEntry } from "./SwipeCleanup";

export function HubCleanupSection() {
  const { t } = useTranslation();
  const door = isPrivateDoor();
  const { data: trashCount } = useTrashCountQuery();

  return (
    <section>
      <AlbumSectionHeading title={t("hub.cleanup")} />
      <div className={classes.cleanupGrid} data-testid="hub-cleanup-grid">
        {door ? (
          <>
            <HubTile
              to="/vault"
              search={{ tool: "duplicates" }}
              label={t("hub.privateDuplicates")}
              icon={IconCopy}
              accent="secondary"
              testId="hub-private-duplicates"
            />
            <HubTile
              to="/vault"
              search={{ tool: "swipe" }}
              label={t("hub.privateSwipe")}
              icon={IconSwipe}
              accent="primary"
              testId="hub-private-swipe"
            />
            <HubTile
              to="/vault"
              label={t("hub.privateWatermark")}
              description={t("hub.privateViewerHint")}
              icon={IconPhotoEdit}
              accent="info"
              testId="hub-private-watermark"
            />
            <HubTile
              to="/vault"
              label={t("hub.privateRestore")}
              description={t("hub.privateViewerHint")}
              icon={IconWand}
              accent="highlight"
              testId="hub-private-restore"
            />
          </>
        ) : (
          <>
            <SwipeCleanupEntry variant="tile" />
            <SwipeCleanupEntry blurry variant="tile" />
            <HubTile
              to="/organizing/duplicates"
              label={t("hub.duplicates")}
              description={t("hub.duplicatesDesc")}
              icon={IconCopy}
              accent="secondary"
              testId="hub-cleanup-duplicates"
            />
            <HubTile
              to="/large-files"
              label={t("hub.large")}
              description={t("hub.largeDesc")}
              icon={IconFile}
              accent="info"
              testId="hub-cleanup-large"
            />
            <HubTile
              to="/organizing/integrity"
              label={t("hub.integrity")}
              description={t("hub.integrityDesc")}
              icon={IconReport}
              accent="neutral"
              testId="hub-cleanup-integrity"
            />
          </>
        )}
        <HubTile
          to="/deleted"
          label={t("photos.deleted")}
          description={t("hub.trashDesc")}
          icon={IconTrash}
          accent="danger"
          count={trashCount && trashCount > 0 ? trashCount : undefined}
          testId="hub-cleanup-deleted"
        />
      </div>
    </section>
  );
}
