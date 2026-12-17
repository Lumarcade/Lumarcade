import { Box, Group, Skeleton, UnstyledButton } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetchPhotoDetailsQuery } from "../../api_client/photos/hooks/useFetchPhotoDetailsQuery";
import { Tile } from "../Tile";
import { NEXT_KEY, PREVIOUS_KEY } from "./lightbox.hotkeys";
import type { LightboxItem } from "./lightbox.types";
import classes from "./ThumbnailNavigation.module.css";

export type ThumbnailNavigationProps = {
  mainSrc?: string;
  prevSrc: string | null;
  prevSrcHash: string | null;
  mainSrcHash: string;
  nextSrc: string | null;
  nextSrcHash: string | null;
  stripItems?: readonly LightboxItem[];
  onSelectItem?: (photoId: string) => void;
  onMovePrevRequest: () => void;
  onMoveNextRequest: () => void;
  isPublic?: boolean;
};

const THUMB_DESKTOP = 56;
const THUMB_PHONE = 44;
const DESKTOP_STRIP_COUNT = 7;
const PHONE_STRIP_COUNT = 5;
const REVEAL_MS = 2500;
const REVEAL_BAND = 160;
const STEP_KEYS = new Set([PREVIOUS_KEY, NEXT_KEY]);

function useReveal(stripRef: React.RefObject<HTMLDivElement | null>) {
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reveal = () => {
      setRevealed(true);
      clearTimeout(timer);
      timer = setTimeout(() => setRevealed(false), REVEAL_MS);
    };
    const onKey = (event: KeyboardEvent) => {
      if (STEP_KEYS.has(event.key)) reveal();
    };
    const stage = stripRef.current?.parentElement;
    const isInteractiveTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest("[data-bottom-bar], button, a"));
    const onPointerMove = (event: PointerEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (stage && event.clientY >= stage.getBoundingClientRect().bottom - REVEAL_BAND) reveal();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (
        event.pointerType === "touch" &&
        stage &&
        event.clientY >= stage.getBoundingClientRect().bottom - REVEAL_BAND
      ) {
        reveal();
      }
    };
    stage?.addEventListener("pointermove", onPointerMove, { passive: true });
    stage?.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      stage?.removeEventListener("pointermove", onPointerMove);
      stage?.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [stripRef]);
  return revealed;
}

function trimStrip(items: readonly LightboxItem[], mainId: string | undefined, maxCount: number): LightboxItem[] {
  if (items.length <= maxCount) return [...items];
  const currentPos = mainId ? items.findIndex(item => item.id === mainId) : Math.floor(items.length / 2);
  const anchor = currentPos >= 0 ? currentPos : Math.floor(items.length / 2);
  let start = Math.max(0, anchor - Math.floor(maxCount / 2));
  const end = Math.min(items.length, start + maxCount);
  if (end - start < maxCount) {
    start = Math.max(0, end - maxCount);
  }
  return items.slice(start, end);
}

/**
 * Bottom thumbnail strip of the lightbox: 7 items on desktop, 5 on phone,
 * jumping straight to any clicked thumbnail.
 */
export function ThumbnailNavigation({
  mainSrc,
  prevSrc,
  prevSrcHash,
  mainSrcHash,
  nextSrc,
  nextSrcHash,
  stripItems,
  onSelectItem,
  onMovePrevRequest,
  onMoveNextRequest,
  isPublic = false,
}: ThumbnailNavigationProps) {
  const { t } = useTranslation();
  const stripRef = useRef<HTMLDivElement>(null);
  const revealed = useReveal(stripRef);
  const isPhone = useMediaQuery("(max-width: 599px)") ?? false;
  const thumbSize = isPhone ? THUMB_PHONE : THUMB_DESKTOP;
  const maxCount = isPhone ? PHONE_STRIP_COUNT : DESKTOP_STRIP_COUNT;

  const hasStrip = stripItems !== undefined && stripItems.length > 0;
  const visibleItems = useMemo(
    () => (hasStrip ? trimStrip(stripItems, mainSrc, maxCount) : []),
    [hasStrip, stripItems, mainSrc, maxCount]
  );

  // Legacy 3-item fallback when a caller does not supply `stripItems`.
  const skipLegacy = isPublic || hasStrip;
  const { data: prevPhotoDetail, isLoading: isPrevLoading } = useFetchPhotoDetailsQuery(prevSrcHash ?? "", skipLegacy);
  const { data: mainPhotoDetail, isLoading: isMainLoading } = useFetchPhotoDetailsQuery(mainSrcHash, skipLegacy);
  const { data: nextPhotoDetail, isLoading: isNextLoading } = useFetchPhotoDetailsQuery(nextSrcHash ?? "", skipLegacy);

  if (hasStrip) {
    return (
      <div
        ref={stripRef}
        data-testid="lightbox-thumb-strip"
        className={classes.strip}
        data-revealed={revealed || undefined}
      >
        <Group justify="center" align="center" gap={4} wrap="nowrap">
          {visibleItems.map(item => {
            const isCurrent = mainSrc ? item.id === mainSrc : item.image_hash === mainSrcHash;
            if (isCurrent) {
              return (
                <Box key={item.id} data-testid="lightbox-thumb-current" className={classes.current}>
                  <Tile
                    image_hash={item.image_hash}
                    width={thumbSize}
                    height={thumbSize}
                    video={item.type === "video"}
                    className={classes.tile}
                  />
                </Box>
              );
            }
            const label =
              item.id === prevSrc
                ? t("lightbox.controls.previous")
                : item.id === nextSrc
                  ? t("lightbox.controls.next")
                  : t("roam.pickphoto");
            return (
              <UnstyledButton
                key={item.id}
                data-testid="lightbox-thumb-item"
                data-photo-id={item.id}
                onClick={() => {
                  if (onSelectItem) {
                    onSelectItem(item.id);
                  } else if (item.id === prevSrc) {
                    onMovePrevRequest();
                  } else if (item.id === nextSrc) {
                    onMoveNextRequest();
                  }
                }}
                className={classes.neighbour}
                aria-label={label}
              >
                <Tile
                  image_hash={item.image_hash}
                  width={thumbSize}
                  height={thumbSize}
                  video={item.type === "video"}
                  className={classes.tile}
                />
              </UnstyledButton>
            );
          })}
        </Group>
      </div>
    );
  }

  return (
    <div
      ref={stripRef}
      data-testid="lightbox-thumb-strip"
      className={classes.strip}
      data-revealed={revealed || undefined}
    >
      <Group justify="center" align="center" gap={4} wrap="nowrap">
        {prevSrc && (
          <UnstyledButton
            onClick={onMovePrevRequest}
            className={classes.neighbour}
            aria-label={t("lightbox.controls.previous")}
          >
            {isPrevLoading ? (
              <Skeleton height={thumbSize} width={thumbSize} />
            ) : (
              <Tile
                image_hash={prevSrcHash || ""}
                width={thumbSize}
                height={thumbSize}
                video={prevPhotoDetail?.video}
                className={classes.tile}
              />
            )}
          </UnstyledButton>
        )}

        <Box className={classes.current}>
          {isMainLoading ? (
            <Skeleton height={thumbSize} width={thumbSize} />
          ) : (
            <Tile
              image_hash={mainSrcHash}
              width={thumbSize}
              height={thumbSize}
              video={mainPhotoDetail?.video}
              className={classes.tile}
            />
          )}
        </Box>

        {nextSrc && (
          <UnstyledButton
            onClick={onMoveNextRequest}
            className={classes.neighbour}
            aria-label={t("lightbox.controls.next")}
          >
            {isNextLoading ? (
              <Skeleton height={thumbSize} width={thumbSize} />
            ) : (
              <Tile
                image_hash={nextSrcHash || ""}
                width={thumbSize}
                height={thumbSize}
                video={nextPhotoDetail?.video}
                className={classes.tile}
              />
            )}
          </UnstyledButton>
        )}
      </Group>
    </div>
  );
}
