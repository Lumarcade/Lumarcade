import type { DuplicateListItem } from "@librephotos/api-client";
import { ActionIcon, Badge, Checkbox, Group, Image, Menu, Tooltip } from "@mantine/core";
import { IconDots, IconTrash, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { serverAddress } from "../../api_client/urls";
import { useFormatLocale } from "../../hooks/useFormatLocale";
import { buttonRoleProps } from "../../util/a11y";
import { formatFileSize } from "../../util/fileSize";
import { PLACEHOLDER_IMAGE } from "../../util/placeholderImage";
import { MediaCard } from "../common/surfaces/MediaCard";
import { formatMatchReasonBadges } from "./duplicateReasons";
import classes from "./DuplicatesPageContent.module.css";
import { getDuplicateTypeColor, getDuplicateTypeIcon } from "./duplicateTypeDisplay";

export function DuplicateCard({
  duplicate,
  onClick,
  onDelete,
  onDismiss,
  isSelected = false,
  onToggleSelect,
}: {
  duplicate: DuplicateListItem;
  onClick: () => void;
  onDelete: () => void;
  /** "Not duplicates" on a pending group, without opening the review dialog (1.6.0.36). */
  onDismiss?: () => void;
  isSelected?: boolean;
  onToggleSelect?: () => void;
}) {
  const { t } = useTranslation();
  const locale = useFormatLocale();
  const isResolved = duplicate.review_status === "resolved";
  const isDismissed = duplicate.review_status === "dismissed";
  const isPending = duplicate.review_status === "pending";
  const typeColor = getDuplicateTypeColor(duplicate.duplicate_type);
  const reasonBadges = formatMatchReasonBadges(duplicate.match_reasons, t);
  const userTags = duplicate.user_tags ?? [];

  return (
    <MediaCard padding={0} className={classes.groupCard} data-selected={isSelected || undefined}>
      {/* Selection checkbox */}
      {onToggleSelect && (
        <Checkbox
          checked={isSelected}
          onChange={e => {
            e.stopPropagation();
            onToggleSelect();
          }}
          className={classes.selectCheckbox}
          pos="absolute"
          top="8px"
          left="8px"
        />
      )}
      {/* Image Preview */}
      <Group gap={1} wrap="nowrap" aria-label={t("duplicates.reviewgroup")} {...buttonRoleProps(onClick)}>
        {duplicate.preview_photos.slice(0, 2).map((photo, index) => (
          <Image
            key={photo.image_hash || index}
            src={photo.thumbnail_url ? `${serverAddress}${photo.thumbnail_url}` : undefined}
            h={100}
            w="50%"
            // Decorative: the surrounding button is named by its aria-label
            alt=""
            fallbackSrc={PLACEHOLDER_IMAGE}
            opacity={isResolved || isDismissed ? 0.6 : 1}
          />
        ))}
      </Group>

      {/* Footer with badges. The count says its type on hover and to a screen reader, since a
          visual-duplicate group reads very differently from an exact copy at a glance. */}
      <Group gap="xs" p="xs" onClick={onClick}>
        <Tooltip label={t(`duplicates.types.${duplicate.duplicate_type}`)}>
          <Badge
            size="sm"
            variant="light"
            color={typeColor}
            leftSection={getDuplicateTypeIcon(duplicate.duplicate_type)}
          >
            {duplicate.photo_count}
          </Badge>
        </Tooltip>
        <Badge size="sm" variant="light" color={isPending ? "orange" : isResolved ? "green" : "gray"}>
          {t(`duplicates.${duplicate.review_status}`)}
        </Badge>
        {/* How alike the group is, when detection stored it (1.6.0.37). */}
        {duplicate.similarity_score !== null && (
          <Tooltip label={t("duplicates.similarpercent", { percent: Math.round(duplicate.similarity_score * 100) })}>
            <Badge size="sm" variant="light">
              {Math.round(duplicate.similarity_score * 100)}%
            </Badge>
          </Tooltip>
        )}
        {duplicate.potential_savings > 1024 * 1024 && (
          <Tooltip label={t("duplicates.potentialSavings")}>
            <Badge size="sm" variant="outline" color="red">
              {formatFileSize(duplicate.potential_savings, locale)}
            </Badge>
          </Tooltip>
        )}
        {reasonBadges.map(label => (
          <Badge key={label} size="xs" variant="light" color="brand">
            {label}
          </Badge>
        ))}
        {userTags.map(tag => (
          <Badge key={tag} size="xs" variant="outline" color="gray">
            #{tag}
          </Badge>
        ))}
        {duplicate.note && (
          <Tooltip label={duplicate.note} multiline w={260}>
            <Badge size="xs" variant="dot" color="gray">
              {t("duplicates.hasNote")}
            </Badge>
          </Tooltip>
        )}
      </Group>

      {/* Context Menu */}
      <Menu shadow="md" width={180} position="bottom-end">
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="white"
            size="sm"
            className={classes.menuButton}
            pos="absolute"
            top="4px"
            right="4px"
            aria-label={t("moreactions")}
            onClick={e => e.stopPropagation()}
          >
            <IconDots size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {isPending && onDismiss && (
            <Menu.Item
              leftSection={<IconX size={14} />}
              onClick={e => {
                e.stopPropagation();
                onDismiss();
              }}
            >
              {t("duplicates.notduplicates")}
            </Menu.Item>
          )}
          <Menu.Item
            leftSection={<IconTrash size={14} />}
            color="red"
            onClick={e => {
              e.stopPropagation();
              onDelete();
            }}
          >
            {t("duplicates.deleteGroup")}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </MediaCard>
  );
}
