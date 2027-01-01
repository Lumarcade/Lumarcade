import { Badge, Text, UnstyledButton } from "@mantine/core";
import type { Icon as TablerIcon } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { Tile } from "../Tile";
import classes from "./AlbumSection.module.css";

export type HubTileAccent = "primary" | "secondary" | "info" | "warning" | "highlight" | "danger" | "neutral";

type Props = Readonly<{
  label: string;
  icon: TablerIcon;
  description?: string;
  to?: string;
  search?: Record<string, string>;
  onClick?: () => void;
  count?: number;
  countLabel?: string;
  highlightBadge?: boolean;
  accent?: HubTileAccent;
  coverHash?: string | null;
  isVideo?: boolean | null;
  testId?: string;
  className?: string;
}>;

/**
 * Equal-height compact horizontal tile for the album hub's category,
 * smart discovery, and cleanup grids.
 */
export function HubTile({
  label,
  icon: Icon,
  description,
  to,
  search,
  onClick,
  count,
  countLabel,
  highlightBadge = false,
  accent = "neutral",
  coverHash,
  isVideo,
  testId,
  className,
}: Props) {
  const showBadge = countLabel !== undefined || (count !== undefined && count > 0);
  const badgeText = countLabel ?? (count !== undefined ? String(count) : undefined);
  const isHighlighted = highlightBadge && (count ?? 0) > 0;

  const content = (
    <>
      {coverHash ? (
        <span className={classes.hubTileThumb} aria-hidden>
          <Tile
            image_hash={coverHash}
            video={isVideo === true}
            width={80}
            height={80}
            className={classes.hubTileThumbImg}
          />
        </span>
      ) : (
        <span className={classes.hubTileIcon} data-accent={accent} aria-hidden>
          <Icon size={20} stroke={1.7} />
        </span>
      )}
      <span className={classes.hubTileBody}>
        <Text fw={600} size="sm" lineClamp={1} className={classes.hubTileTitle}>
          {label}
        </Text>
        {description ? (
          <Text size="xs" c="dimmed" lineClamp={1} className={classes.hubTileDesc}>
            {description}
          </Text>
        ) : null}
      </span>
      {showBadge && badgeText !== undefined ? (
        <Badge
          size="sm"
          radius="xl"
          variant={isHighlighted ? "filled" : "light"}
          color={isHighlighted ? (accent === "danger" ? "red" : "orange") : "gray"}
          className={classes.hubTileBadge}
          data-testid={testId ? `${testId}-badge` : undefined}
        >
          {badgeText}
        </Badge>
      ) : null}
    </>
  );

  if (to) {
    return (
      <Link
        to={to}
        search={search}
        aria-label={label}
        data-testid={testId}
        className={clsx(classes.hubTile, className)}
      >
        {content}
      </Link>
    );
  }

  return (
    <UnstyledButton
      type="button"
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      className={clsx(classes.hubTile, className)}
    >
      {content}
    </UnstyledButton>
  );
}
