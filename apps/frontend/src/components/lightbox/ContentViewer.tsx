import { Modal } from "@mantine/core";
import { useDisclosure, useFullscreenDocument, useHotkeys } from "@mantine/hooks";
import type React from "react";
import { useCallback, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetchPhotoDetailsQuery } from "../../api_client/photos/hooks";
import { useCopyPhotoToClipboard } from "../../hooks/useCopyPhotoToClipboard";
import { isPhotoSphere } from "../panorama/photoSphere";
import classes from "./ContentViewer.module.css";
import { ViewerDialogs, ViewerOverlays, ViewerSidePanel } from "./ContentViewerParts";
import { escapeTargetsDialog } from "./escapeTarget";
import { ImagePreloader } from "./ImagePreloader";
import {
  COPY_KEY,
  NEXT_KEY,
  PANORAMA_KEY,
  PLAY_PAUSE_KEY,
  PREVIOUS_KEY,
  SEEK_BACK_KEY,
  SEEK_FORWARD_KEY,
  SEEK_LONG_BACK_KEY,
  SEEK_LONG_FORWARD_KEY,
} from "./lightbox.hotkeys";
import type { ContentViewerProps, FaceLocationType } from "./lightbox.types";
import { createLightboxCommands, LightboxCommandsContext } from "./lightboxCommands";
import { LightboxControls } from "./LightboxControls";
import { liveTextBlocks, mainSlide } from "./lightboxSlide";
import { LightboxStage } from "./LightboxStage";
import { MediaDisplay } from "./MediaDisplay";
import { NeighbourMedia } from "./NeighbourMedia";
import { usePhotoActionHotkeys } from "./photoActionHotkeys";
import { useEditorJustClosed } from "./photoEditorLauncher";
import { useAfterTrashToggle } from "./useAfterTrashToggle";
import { useViewerMode } from "./useViewerMode";
import { useWallDisplay } from "./useWallDisplay";
import { SEEK_LONG_STEP_SECONDS, SEEK_STEP_SECONDS } from "./videoFailure";
import { VideoStartContext } from "./videoStart";
import { ViewerDarkScope } from "./ViewerDarkScope";

const handleDragStart = (event: React.DragEvent) => {
  event.preventDefault();
};

function useViewerKeys(cfg: {
  commands: ReturnType<typeof createLightboxCommands>;
  panorama: { active: boolean; toggle: () => void };
  prevSrc: string | null;
  nextSrc: string | null;
  onMovePrevRequest: () => void;
  onMoveNextRequest: () => void;
  handleEscape: (event: KeyboardEvent) => void;
  type: "photo" | "video";
  setPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  toggleZoom: () => void;
  setLightBoxSidebarShow: React.Dispatch<React.SetStateAction<boolean>>;
  canActOnPhoto: boolean;
  toggleFullscreen: () => void | Promise<void>;
  toggleSlideshow: () => void;
  hasOcrText: boolean;
  toggleOcrText: () => void;
  canCopyPhoto: boolean;
  handleCopyPhoto: () => void | Promise<void>;
}) {
  useHotkeys([
    [PREVIOUS_KEY, () => !cfg.panorama.active && cfg.prevSrc && cfg.onMovePrevRequest()],
    [NEXT_KEY, () => !cfg.panorama.active && cfg.nextSrc && cfg.onMoveNextRequest()],
    [SEEK_BACK_KEY, () => cfg.commands.emit("seek", -SEEK_STEP_SECONDS)],
    [SEEK_FORWARD_KEY, () => cfg.commands.emit("seek", SEEK_STEP_SECONDS)],
    [SEEK_LONG_BACK_KEY, () => cfg.commands.emit("seek", -SEEK_LONG_STEP_SECONDS)],
    [SEEK_LONG_FORWARD_KEY, () => cfg.commands.emit("seek", SEEK_LONG_STEP_SECONDS)],
    ["Escape", cfg.handleEscape],
    [PLAY_PAUSE_KEY, () => cfg.type === "video" && cfg.setPlaying(prev => !prev)],
    ["z", () => cfg.type === "photo" && !cfg.panorama.active && cfg.toggleZoom()],
    [PANORAMA_KEY, cfg.panorama.toggle],
    ["i", () => cfg.setLightBoxSidebarShow(prev => !prev)],
    ...usePhotoActionHotkeys(cfg.commands, cfg.canActOnPhoto),
    ["g", () => void cfg.toggleFullscreen()],
    ["s", cfg.toggleSlideshow],
    ["t", () => cfg.hasOcrText && cfg.toggleOcrText()],
    [
      COPY_KEY,
      (event: KeyboardEvent) => {
        if (!cfg.canCopyPhoto || window.getSelection()?.toString()) return;
        event.preventDefault();
        void cfg.handleCopyPhoto();
      },
      { preventDefault: false },
    ],
  ]);
}

export function ContentViewer(props: ContentViewerProps) {
  const { mainSrc, mainSrcHash, nextSrc, nextSrcHash, nextLoading, prevSrc, prevSrcHash, type } = props;
  const { onCloseRequest, onMovePrevRequest, onMoveNextRequest, enableZoom, isPublic, publicAlbumSlug } = props;
  const { onPhotoSelect, startSlideshow, gridItem, onTrashToggled, beforeTrash, toolbarTitle } = props;
  const { region, regionSeconds, footer } = props;
  const [lightboxSidebarShow, setLightBoxSidebarShow] = useState(false);
  const [faceLocation, setFaceLocation] = useState<FaceLocationType>(null);

  const contentRef = useRef<HTMLDivElement>(null);
  // Fullscreen support. The whole document goes fullscreen, as it always has
  // here: Mantine 8's useFullscreen() took no element (the contentRef this used
  // to be handed was ignored), and useFullscreenDocument is its Mantine 9 successor.
  const { toggle: toggleFullscreen, fullscreen: isFullscreen } = useFullscreenDocument();

  // Use image_hash for API calls since backend still uses image_hash for lookup
  // Skip this query on public pages since we don't have authenticated access to photo details
  const { data: photoDetails, isLoading: isPhotoDetailsLoading } = useFetchPhotoDetailsQuery(mainSrcHash, isPublic);
  const { mainType } = mainSlide(type, isPublic, isPhotoDetailsLoading);
  const { t } = useTranslation();
  // Marking a face the detector missed; the hover box of a listed face would cover the drawing.
  const clearFaceLocation = useCallback(() => setFaceLocation(null), []);
  // A photo sphere opens flat; "360° view" (V) shows it in the panorama viewer (#483). A public
  // page has no details, so the grid's entry says whether it is one.
  const heldAtFace = useContext(VideoStartContext)?.hold;
  const modes = useViewerMode({
    mainSrc,
    mainSrcHash,
    still: type === "photo",
    sphere: type === "photo" && isPhotoSphere(photoDetails ?? gridItem),
    thumbnailRevision: photoDetails?.thumbnail_revision,
    onStartFace: clearFaceLocation,
    startsPaused: heldAtFace,
  });
  const { zoom, panorama, faceDrawing, rotation, playing, setPlaying, showOcrText, toggleOcrText, held } = modes;
  const { isZoomed, scale, toggleZoom } = zoom;
  // The rotate buttons only show once the details are in.
  const { rotationAngle, imageCacheKey, turnedSinceDetails, suppressRotationTransition, rotate, onImageLoad } =
    rotation;
  const next = { nextSrc, nextLoading, onMoveNextRequest };
  const wallDisplay = useWallDisplay({ startSlideshow, isPublic, type, mainSrc, held, ...next });
  const { slideshow } = wallDisplay;
  const qrPhoto = { isPublic, id: mainSrc, hash: mainSrcHash, slug: publicAlbumSlug };
  // A drawn box is read against the layer's on-screen rect, which stays right
  // through zoom and pan but not through rotation: the rect of a rotated
  // rectangle is its bounding box, so the fractions would not line up.
  const addFaceBlockedReason = rotationAngle % 360 !== 0 ? t("lightbox.addface.rotated") : undefined;
  const editorClosed = useEditorJustClosed();
  const neighbour = { type, faceLocation, handleDragStart, playing: false };
  const reviewedFace = mainType === "photo" && !turnedSinceDetails ? (region ?? null) : null;

  // Copy to clipboard: the toolbar menu and Ctrl/Cmd+C, for still photos on
  // pages that have an image clipboard at all (secure contexts only).
  const { supported: canCopyToClipboard, copy: copyPhotoToClipboard } = useCopyPhotoToClipboard();
  const canCopyPhoto = canCopyToClipboard && type === "photo";
  const handleCopyPhoto = useCallback(() => {
    if (canCopyPhoto) copyPhotoToClipboard({ imageHash: mainSrcHash, cacheKey: imageCacheKey });
  }, [canCopyPhoto, copyPhotoToClipboard, mainSrcHash, imageCacheKey]);

  const ocrBlocks = liveTextBlocks(photoDetails, type);
  const hasOcrText = ocrBlocks !== undefined;

  // Handle close - exit fullscreen first if active
  const handleClose = () => {
    if (isFullscreen) document.exitFullscreen?.();
    onCloseRequest();
  };

  const handleAfterTrashToggle = useAfterTrashToggle({
    mainSrc,
    mainSrcHash,
    nextSrc,
    prevSrc,
    onMoveNextRequest,
    onMovePrevRequest,
    onClose: handleClose,
    onTrashToggled,
  });

  const [commands] = useState(createLightboxCommands);
  useViewerKeys({
    commands,
    panorama,
    prevSrc,
    nextSrc,
    onMovePrevRequest,
    onMoveNextRequest,
    handleEscape: (event: KeyboardEvent) => {
      if (!escapeTargetsDialog(event.target, contentRef.current?.closest('[role="dialog"]') ?? null)) return;
      if (panorama.active) panorama.exit();
      else handleClose();
    },
    type,
    setPlaying,
    toggleZoom,
    setLightBoxSidebarShow,
    canActOnPhoto: !!photoDetails && !isPublic,
    toggleFullscreen,
    toggleSlideshow: slideshow.toggleSlideshow,
    hasOcrText,
    toggleOcrText,
    canCopyPhoto,
    handleCopyPhoto,
  });
  const [watermarkOpen, watermarkHandlers] = useDisclosure(false);
  const canWatermark = !isPublic && type !== "video" && Boolean(mainSrcHash);
  return (
    <LightboxCommandsContext.Provider value={commands}>
      <Modal.Root opened onClose={handleClose} fullScreen closeOnEscape={false}>
        <Modal.Overlay color="black" backgroundOpacity={1} />
        <Modal.Content bg="transparent">
          <Modal.Body
            ref={contentRef}
            // The focus trap otherwise lands on the first toolbar button, which
            // then shows a focus ring as soon as a shortcut key is pressed. Back
            // from the editor, the Edit button takes it (LightboxEditButton).
            data-autofocus={!editorClosed || undefined}
            tabIndex={-1}
            className={classes.body}
          >
            <ViewerDarkScope className={classes.viewer}>
              <div className={classes.column}>
                <div className={classes.stage} data-info={lightboxSidebarShow || undefined} {...wallDisplay.stageProps}>
                  <ImagePreloader prevSrc={prevSrcHash} mainSrc={mainSrcHash} nextSrc={nextSrcHash} />

                  <LightboxControls
                    isPhotoDetailsLoading={isPhotoDetailsLoading}
                    photoDetail={photoDetails}
                    lightboxSidebarShow={lightboxSidebarShow}
                    setLightBoxSidebarShow={setLightBoxSidebarShow}
                    isPublic={isPublic}
                    enableZoom={enableZoom}
                    type={type}
                    isZoomed={isZoomed}
                    toggleZoom={toggleZoom}
                    onCloseRequest={handleClose}
                    onRotate={rotate}
                    playing={playing}
                    setPlaying={setPlaying}
                    isFullscreen={isFullscreen}
                    toggleFullscreen={() => void toggleFullscreen()}
                    isSlideshowActive={slideshow.isSlideshowActive}
                    toggleSlideshow={slideshow.toggleSlideshow}
                    slideshowInterval={slideshow.slideshowInterval}
                    setSlideshowInterval={slideshow.setSlideshowInterval}
                    slideshowProgress={slideshow.slideshowProgress}
                    panorama={panorama}
                    hasOcrText={hasOcrText}
                    showOcrText={showOcrText}
                    toggleOcrText={toggleOcrText}
                    onCopyToClipboard={canCopyPhoto ? handleCopyPhoto : undefined}
                    onOpenWallDisplay={wallDisplay.openSettings}
                    onOpenWatermarkRemover={canWatermark ? watermarkHandlers.open : undefined}
                    onAfterTrashToggle={handleAfterTrashToggle}
                    beforeTrash={beforeTrash}
                    title={toolbarTitle}
                  />

                  <LightboxStage
                    mainSrc={mainSrc}
                    nextSrc={nextSrc}
                    prevSrc={prevSrc}
                    onMoveNextRequest={onMoveNextRequest}
                    onMovePrevRequest={onMovePrevRequest}
                    zoom={zoom}
                    gesturesEnabled={!panorama.active}
                    zoomable={mainType === "photo" && !faceDrawing.isDrawing}
                    quarterTurned={rotationAngle % 180 !== 0}
                    previous={
                      <NeighbourMedia {...neighbour} id={prevSrc ?? undefined} image_hash={prevSrcHash ?? undefined} />
                    }
                    main={
                      <MediaDisplay
                        id={mainSrc}
                        image_hash={mainSrcHash}
                        isMainContent
                        type={mainType}
                        faceLocation={faceLocation ?? reviewedFace}
                        faceSpotlight={faceLocation === null && reviewedFace !== null}
                        videoFace={
                          mainType === "video" && region ? { box: region, seconds: regionSeconds ?? null } : undefined
                        }
                        scale={scale}
                        handleDragStart={handleDragStart}
                        playing={playing && !wallDisplay.asleep}
                        {...slideshow.mediaEvents}
                        rotationAngle={rotationAngle}
                        imageCacheKey={imageCacheKey}
                        turnedSinceDetails={turnedSinceDetails}
                        suppressRotationTransition={suppressRotationTransition}
                        onImageLoad={onImageLoad}
                        ocrBlocks={ocrBlocks}
                        showOcrText={showOcrText}
                        drawingFace={faceDrawing.isDrawing}
                        onFaceDrawn={faceDrawing.onDrawn}
                        onCancelDrawFace={faceDrawing.cancel}
                        isPublic={isPublic}
                        panoramaActive={panorama.active}
                        onPanoramaError={panorama.fail}
                        {...(photoDetails ? { photoDetails } : {})}
                      />
                    }
                    next={
                      <NeighbourMedia {...neighbour} id={nextSrc ?? undefined} image_hash={nextSrcHash ?? undefined} />
                    }
                  />

                  <ViewerOverlays
                    prevSrc={prevSrc}
                    prevSrcHash={prevSrcHash}
                    mainSrcHash={mainSrcHash}
                    nextSrc={nextSrc}
                    nextSrcHash={nextSrcHash}
                    onMovePrevRequest={onMovePrevRequest}
                    onMoveNextRequest={onMoveNextRequest}
                    isPublic={isPublic}
                    wall={wallDisplay}
                    photo={qrPhoto}
                    details={photoDetails}
                  />
                </div>
                {footer && <div className={classes.footer}>{footer}</div>}
              </div>

              <ViewerSidePanel
                show={lightboxSidebarShow}
                asleep={wallDisplay.asleep}
                wake={wallDisplay.wake}
                wakeAt={wallDisplay.wakeAt}
                id={mainSrcHash}
                closeSidepanel={() => setLightBoxSidebarShow(!lightboxSidebarShow)}
                isPublic={isPublic}
                publicAlbumSlug={publicAlbumSlug}
                gridItem={gridItem}
                setFaceLocation={setFaceLocation}
                onPhotoSelect={onPhotoSelect}
                onAddFaceRequest={type === "photo" ? faceDrawing.start : undefined}
                onCancelAddFace={faceDrawing.cancel}
                isDrawingFace={faceDrawing.isDrawing}
                addFaceBlockedReason={addFaceBlockedReason}
              />
            </ViewerDarkScope>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
      <ViewerDialogs
        isPublic={isPublic}
        faceDrawing={faceDrawing}
        wallDialog={wallDisplay.dialog}
        canWatermark={canWatermark}
        watermarkOpen={watermarkOpen}
        closeWatermark={watermarkHandlers.close}
        mainSrcHash={mainSrcHash}
        onPhotoSelect={onPhotoSelect}
      />
    </LightboxCommandsContext.Provider>
  );
}
