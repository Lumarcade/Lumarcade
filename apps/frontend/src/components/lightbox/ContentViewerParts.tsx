import type React from "react";
import { useTranslation } from "react-i18next";
import { ModalPersonEdit } from "../modals/ModalPersonEdit";
import { Sidebar } from "./Sidebar";
import { SlideshowOverlays } from "./SlideshowOverlays";
import { ThumbnailNavigation } from "./ThumbnailNavigation";
import { WallDisplayModal } from "./WallDisplayModal";
import { WallDisplaySleep } from "./WallDisplaySleep";
import { WatermarkRemoverModal } from "./WatermarkRemoverModal";

export function ViewerDialogs({
  isPublic,
  faceDrawing,
  wallDialog,
  canWatermark,
  watermarkOpen,
  closeWatermark,
  mainSrcHash,
  onPhotoSelect,
}: Readonly<{
  isPublic: boolean;
  faceDrawing: {
    drawnBox: unknown;
    cancel: () => void;
    onPersonChosen: React.ComponentProps<typeof ModalPersonEdit>["onPersonChosen"];
  };
  wallDialog: React.ComponentProps<typeof WallDisplayModal>;
  canWatermark: boolean;
  watermarkOpen: boolean;
  closeWatermark: () => void;
  mainSrcHash: string | null | undefined;
  onPhotoSelect?: (id: string) => void;
}>) {
  const { t } = useTranslation();
  return (
    <>
      {!isPublic && (
        <ModalPersonEdit
          isOpen={!!faceDrawing.drawnBox}
          onRequestClose={faceDrawing.cancel}
          selectedFaces={[]}
          prompt={t("lightbox.addface.whoisit")}
          onPersonChosen={faceDrawing.onPersonChosen}
        />
      )}
      <WallDisplayModal {...wallDialog} />
      {canWatermark && mainSrcHash && (
        <WatermarkRemoverModal
          opened={watermarkOpen}
          onClose={closeWatermark}
          imageHash={mainSrcHash}
          onPhotoSelect={onPhotoSelect}
        />
      )}
    </>
  );
}

export function ViewerOverlays({
  prevSrc,
  prevSrcHash,
  mainSrcHash,
  nextSrc,
  nextSrcHash,
  onMovePrevRequest,
  onMoveNextRequest,
  isPublic,
  wall,
  photo,
  details,
}: Readonly<{
  prevSrc: string | null;
  prevSrcHash: string | null;
  mainSrcHash: string;
  nextSrc: string | null;
  nextSrcHash: string | null;
  onMovePrevRequest: () => void;
  onMoveNextRequest: () => void;
  isPublic: boolean;
  wall: React.ComponentProps<typeof SlideshowOverlays>["wall"];
  photo: React.ComponentProps<typeof SlideshowOverlays>["photo"];
  details: React.ComponentProps<typeof SlideshowOverlays>["details"];
}>) {
  return (
    <>
      <ThumbnailNavigation
        prevSrc={prevSrc}
        prevSrcHash={prevSrcHash}
        mainSrcHash={mainSrcHash}
        nextSrc={nextSrc}
        nextSrcHash={nextSrcHash}
        onMovePrevRequest={onMovePrevRequest}
        onMoveNextRequest={onMoveNextRequest}
        isPublic={isPublic}
      />
      <SlideshowOverlays wall={wall} photo={photo} details={details} />
    </>
  );
}

export function ViewerSidePanel({
  show,
  asleep,
  wake,
  wakeAt,
  ...sidebarProps
}: Readonly<
  {
    show: boolean;
    asleep: boolean;
    wake: () => void;
    wakeAt: number | null;
  } & React.ComponentProps<typeof Sidebar>
>) {
  return (
    <>
      {show && <Sidebar {...sidebarProps} />}
      {asleep && <WallDisplaySleep onWake={wake} wakeAt={wakeAt} />}
    </>
  );
}
