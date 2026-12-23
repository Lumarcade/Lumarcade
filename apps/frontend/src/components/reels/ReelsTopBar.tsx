import { ActionIcon } from "@mantine/core";
import { IconArrowLeft, IconMaximize, IconMinimize } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import classes from "./ReelsFeed.module.css";
import type { ReelsOrientation } from "./useReelsQueue";

const ORIENTATIONS: readonly ReelsOrientation[] = ["all", "portrait", "landscape"];

type ReelsTopBarProps = {
  visible: boolean;
  orientation: ReelsOrientation;
  isFullscreen: boolean;
  canFullscreen?: boolean;
  onBack: () => void;
  onOrientationChange: (next: ReelsOrientation) => void;
  onToggleFullscreen: () => void;
  onHoverChange: (hovered: boolean) => void;
};

export function ReelsTopBar({
  visible,
  orientation,
  isFullscreen,
  canFullscreen = true,
  onBack,
  onOrientationChange,
  onToggleFullscreen,
  onHoverChange,
}: ReelsTopBarProps) {
  const { t } = useTranslation();

  return (
    <div
      data-testid="reels-topbar"
      data-visible={visible ? "true" : "false"}
      className={visible ? classes.topBar : `${classes.topBar} ${classes.topBarHidden}`}
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
      onFocusCapture={() => onHoverChange(true)}
      onBlurCapture={() => onHoverChange(false)}
    >
      <ActionIcon
        variant="subtle"
        size="lg"
        radius="xl"
        aria-label={t("reels.back")}
        className={classes.backButton}
        onClick={onBack}
      >
        <IconArrowLeft size={20} />
      </ActionIcon>

      <div className={classes.filterGroup} role="group" aria-label={t("reels.title")}>
        {ORIENTATIONS.map(value => {
          const active = orientation === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              className={active ? `${classes.filterChip} ${classes.filterChipActive}` : classes.filterChip}
              onClick={() => onOrientationChange(value)}
            >
              {t(`reels.orientation.${value}`)}
            </button>
          );
        })}
      </div>

      {canFullscreen && (
        <ActionIcon
          data-testid="reels-fullscreen-btn"
          variant="subtle"
          size="lg"
          radius="xl"
          aria-label={t(isFullscreen ? "lightbox.controls.exitfullscreen" : "lightbox.controls.fullscreen")}
          className={classes.fullscreenButton}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? <IconMinimize size={20} /> : <IconMaximize size={20} />}
        </ActionIcon>
      )}
    </div>
  );
}
