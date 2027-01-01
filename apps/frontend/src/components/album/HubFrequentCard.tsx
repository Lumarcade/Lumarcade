import { Skeleton, Text } from "@mantine/core";
import type { Icon as TablerIcon } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { Tile } from "../Tile";
import classes from "./AlbumSection.module.css";

type Props = Readonly<{
  to: string;
  label: string;
  countLabel: string;
  icon: TablerIcon;
  coverHash?: string | null;
  isVideo?: boolean | null;
  errorText?: string | null;
  isLoading?: boolean;
  testId?: string;
}>;

/**
 * Compact 16:10 frequent-access card for the album hub.
 * Displays a cover thumbnail with a bottom scrim when media exists,
 * or a soft dark gradient with a centered icon when empty.
 */
export function HubFrequentCard({
  to,
  label,
  countLabel,
  icon: Icon,
  coverHash,
  isVideo,
  errorText,
  isLoading = false,
  testId,
}: Props) {
  if (isLoading) {
    return <Skeleton className={classes.frequentSkeleton} radius={14} />;
  }

  const hasCover = Boolean(coverHash);

  return (
    <Link
      to={to}
      aria-label={label}
      data-testid={testId}
      className={clsx(classes.frequentCard, !hasCover && classes.frequentCardEmpty)}
    >
      {hasCover && coverHash ? (
        <>
          <Tile
            image_hash={coverHash}
            video={isVideo === true}
            width={360}
            height={225}
            className={classes.frequentCardImage}
          />
          <span className={classes.frequentCardScrim} aria-hidden />
        </>
      ) : (
        <span className={classes.frequentCardCenterIcon} aria-hidden>
          <Icon size={30} stroke={1.5} />
        </span>
      )}
      <span className={classes.frequentCardMeta}>
        <Text fw={600} size="sm" c="white" lineClamp={1} className={classes.frequentCardTitle}>
          {label}
        </Text>
        <Text size="xs" lineClamp={errorText ? 2 : 1} className={classes.frequentCardCount}>
          {errorText ?? countLabel}
        </Text>
      </span>
    </Link>
  );
}
