import { Media } from "@librephotos/api-client";
import { Button, Drawer, Text } from "@mantine/core";
import { IconVideo } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sidebar } from "../lightbox/Sidebar";
import { AlbumEditModal } from "../modals/AlbumEdit/AlbumEditModal";
import { MovePhotosModal } from "../movephotos/MovePhotosModal";
import classes from "./ReelsFeed.module.css";
import type { ReelsOrientation, ReelsPhoto } from "./useReelsQueue";

const TOP_BAR_IDLE_MS = 3000;

export function useTopBarAutoFade(alwaysVisible: boolean) {
  const [visible, setVisible] = useState(true);
  const hoveredRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleHide = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (hoveredRef.current || alwaysVisible) return;
    timerRef.current = setTimeout(() => {
      if (!hoveredRef.current) setVisible(false);
    }, TOP_BAR_IDLE_MS);
  }, [alwaysVisible]);

  const reveal = useCallback(() => {
    setVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  const setHovered = useCallback(
    (hovered: boolean) => {
      hoveredRef.current = hovered;
      if (hovered) {
        setVisible(true);
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      } else {
        scheduleHide();
      }
    },
    [scheduleHide]
  );

  useEffect(() => {
    if (alwaysVisible) {
      setVisible(true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }
    scheduleHide();
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [alwaysVisible, scheduleHide]);

  return { visible: visible || alwaysVisible, reveal, setHovered };
}

export function ReelsEmptyState({
  orientation,
  onShowAll,
}: Readonly<{ orientation: ReelsOrientation; onShowAll: () => void }>) {
  const { t } = useTranslation();
  return (
    <div className={classes.centerState}>
      <IconVideo size={40} opacity={0.65} />
      <Text size="sm" c="gray.3">
        {orientation === "all" ? t("reels.empty.all") : t("reels.empty.filtered")}
      </Text>
      {orientation !== "all" && (
        <Button variant="white" color="dark" size="xs" radius="xl" onClick={onShowAll}>
          {t("reels.empty.showAll")}
        </Button>
      )}
    </div>
  );
}

type ReelsModalsProps = Readonly<{
  infoPhotoHash: string | null;
  onCloseInfo: () => void;
  albumTarget: ReelsPhoto | null;
  onCloseAlbum: () => void;
  moveTarget: ReelsPhoto | null;
  onCloseMove: () => void;
}>;

export function ReelsModals({
  infoPhotoHash,
  onCloseInfo,
  albumTarget,
  onCloseAlbum,
  moveTarget,
  onCloseMove,
}: ReelsModalsProps) {
  return (
    <>
      <Drawer
        opened={infoPhotoHash !== null}
        onClose={onCloseInfo}
        position="right"
        size="md"
        withCloseButton={false}
        padding={0}
        withinPortal
      >
        {infoPhotoHash && (
          <Sidebar id={infoPhotoHash} isPublic={false} closeSidepanel={onCloseInfo} setFaceLocation={() => {}} />
        )}
      </Drawer>

      {albumTarget && (
        <AlbumEditModal
          isOpen
          onRequestClose={onCloseAlbum}
          selection={{
            kind: "some",
            items: [
              {
                id: albumTarget.id,
                image_hash: albumTarget.image_hash || albumTarget.id,
                type: Media.VIDEO,
              },
            ],
          }}
        />
      )}

      {moveTarget && (
        <MovePhotosModal
          opened
          onClose={onCloseMove}
          selection={{
            image_hashes: [moveTarget.image_hash || moveTarget.id],
          }}
          onDone={onCloseMove}
        />
      )}
    </>
  );
}

export function ReelsCountdownBar({
  remaining,
  onPlayNow,
  onCancel,
  onRetry,
}: Readonly<{ remaining: number | null; onPlayNow: () => void; onCancel: () => void; onRetry?: () => void }>) {
  const { t } = useTranslation();
  if (onRetry) {
    return (
      <div className={classes.countdownBar} role="status">
        <span className={classes.countdownText}>{t("reels.nextFailed")}</span>
        <Button
          size="sm"
          radius="xl"
          variant="white"
          color="dark"
          onClick={() => {
            onPlayNow();
            onRetry();
          }}
        >
          {t("reels.continue")}
        </Button>
      </div>
    );
  }
  if (remaining === null) return null;
  return (
    <div className={classes.countdownBar} role="status" aria-live="polite">
      <span className={classes.countdownText}>{t("reels.countdown", { seconds: remaining })}</span>
      <Button size="compact-xs" radius="xl" variant="white" color="dark" onClick={onPlayNow}>
        {t("reels.playNow")}
      </Button>
      <Button size="compact-xs" radius="xl" variant="subtle" color="gray.2" onClick={onCancel}>
        {t("reels.cancel")}
      </Button>
    </div>
  );
}
