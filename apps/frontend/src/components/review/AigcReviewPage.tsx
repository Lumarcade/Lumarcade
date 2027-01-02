import type { AigcReviewAction, AigcStatus, ReviewItem } from "@librephotos/api-client";
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
} from "@mantine/core";
import { IconArrowBackUp, IconCheck, IconLock, IconRobot, IconTrash, IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAigcReviewActionMutation, useAigcReviewQuery } from "../../api_client/review";
import { notification } from "../../service/notifications";
import { MediaThumbnail } from "../common/MediaThumbnail";
import { MediaCard } from "../common/surfaces/MediaCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";
import { ReviewErrorAlert, ReviewPaginationBar } from "./ReviewListControls";

const REVIEW_PAGE_SIZE = 40;

function formatBadge(item: ReviewItem, t: ReturnType<typeof useTranslation>["t"]): string {
  const pct = Math.round((item.aigc_score ?? 0) * 100);
  if (item.video && item.aigc_peak_frame_score !== null && item.aigc_source === "visual") {
    const peak = Math.round(item.aigc_peak_frame_score * 100);
    return t("contentReview.aigc.badgeVideo", { score: pct, peak });
  }
  if (item.aigc_source.startsWith("metadata:")) {
    const tool = item.aigc_source.slice("metadata:".length) || t("contentReview.aigc.metadataFallback");
    return t("contentReview.aigc.badgeMetadata", { score: pct, tool });
  }
  return t("contentReview.aigc.badgeVisual", { score: pct });
}

function AigcItemCard({
  item,
  status,
  checked,
  onToggle,
  onAction,
}: Readonly<{
  item: ReviewItem;
  status: AigcStatus;
  checked: boolean;
  onToggle: (hash: string) => void;
  onAction: (hashes: string[], action: AigcReviewAction) => void;
}>) {
  const { t } = useTranslation();
  return (
    <MediaCard padding="xs">
      <MediaCard.Section pos="relative">
        <Box h={180} style={{ overflow: "hidden" }}>
          <MediaThumbnail imageHash={item.image_hash} size={180} fill video={item.video} alt={item.image_hash} />
        </Box>
        <Checkbox
          pos="absolute"
          top={8}
          left={8}
          checked={checked}
          onChange={() => onToggle(item.image_hash)}
          aria-label={t("contentReview.selectItem")}
        />
        <Badge
          pos="absolute"
          bottom={8}
          left={8}
          right={8}
          color={item.aigc_source.startsWith("metadata:") ? "orange" : "brand"}
          variant="filled"
          size="sm"
        >
          {formatBadge(item, t)}
        </Badge>
      </MediaCard.Section>

      <Stack gap={6} mt="xs">
        <Group gap={6} wrap="wrap">
          {status !== "ignored" && (
            <Button size="compact-xs" variant="light" onClick={() => onAction([item.image_hash], "ignore")}>
              {t("contentReview.aigc.ignoreShort")}
            </Button>
          )}
          {status === "pending" && (
            <Button
              size="compact-xs"
              variant="light"
              color="orange"
              onClick={() => onAction([item.image_hash], "confirm")}
            >
              {t("contentReview.aigc.confirmShort")}
            </Button>
          )}
          {status !== "pending" && (
            <Button size="compact-xs" variant="light" onClick={() => onAction([item.image_hash], "reset")}>
              {t("contentReview.undoBtn")}
            </Button>
          )}
          <Button size="compact-xs" variant="subtle" onClick={() => onAction([item.image_hash], "move_to_vault")}>
            {t("contentReview.vaultShort")}
          </Button>
          <Button size="compact-xs" variant="subtle" color="red" onClick={() => onAction([item.image_hash], "trash")}>
            {t("contentReview.trashShort")}
          </Button>
        </Group>
      </Stack>
    </MediaCard>
  );
}

export function AigcReviewPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AigcStatus>("pending");
  const [threshold, setThreshold] = useState<string>("0.3");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);

  const minScore = Number(threshold);
  const { data, isLoading, isFetching, isError, refetch } = useAigcReviewQuery(
    minScore,
    status,
    page,
    REVIEW_PAGE_SIZE
  );
  const actionMutation = useAigcReviewActionMutation();

  const items = data?.items ?? [];
  const total = data?.total ?? items.length;
  const hasMore = Boolean(data?.has_more);
  const pageSize = data?.page_size && data.page_size > 0 ? data.page_size : REVIEW_PAGE_SIZE;
  const allChecked = items.length > 0 && selected.length === items.length;

  useEffect(() => {
    if (!isLoading && !isError && page > 1 && items.length === 0 && total > 0) {
      setPage(prev => Math.max(1, Math.min(prev - 1, Math.ceil(total / pageSize))));
    }
  }, [isLoading, isError, page, items.length, total, pageSize]);

  const toggleItem = (hash: string) => {
    setSelected(prev => (prev.includes(hash) ? prev.filter(x => x !== hash) : [...prev, hash]));
  };

  const toggleAll = () => {
    setSelected(allChecked ? [] : items.map(i => i.image_hash));
  };

  const runAction = (hashes: string[], action: AigcReviewAction) => {
    if (hashes.length === 0) return;
    actionMutation.mutate(
      { image_hashes: hashes, action },
      {
        onSuccess: res => {
          setSelected(prev => prev.filter(h => !hashes.includes(h)));
          if (hashes.length >= items.length && page > 1 && !hasMore) {
            setPage(prev => Math.max(1, prev - 1));
          }
          notification.info(t("contentReview.actionDone", { count: res.updated }));
        },
        onError: () => {
          notification.requestFailed(t("contentReview.aigc.title"), t("contentReview.actionError"));
        },
      }
    );
  };

  return (
    <>
      <PageHeader title={t("contentReview.aigc.title")} subtitle={t("contentReview.aigc.subtitle")} />
      <PageBody gap="md">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Tabs
            value={status}
            onChange={val => {
              if (val === "pending" || val === "confirmed" || val === "ignored") {
                setStatus(val);
                setPage(1);
                setSelected([]);
              }
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="pending">{t("contentReview.aigc.tabPending")}</Tabs.Tab>
              <Tabs.Tab value="confirmed">{t("contentReview.aigc.tabConfirmed")}</Tabs.Tab>
              <Tabs.Tab value="ignored">{t("contentReview.aigc.tabIgnored")}</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <Group gap="xs">
            <Text size="sm" c="dimmed">
              {t("contentReview.thresholdLabel")}
            </Text>
            <SegmentedControl
              size="xs"
              value={threshold}
              onChange={val => {
                setThreshold(val);
                setPage(1);
                setSelected([]);
              }}
              data={[
                { value: "0.3", label: "30%" },
                { value: "0.5", label: "50%" },
                { value: "0.8", label: "80%" },
              ]}
            />
          </Group>
        </Group>

        {!isError && items.length > 0 && (
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Checkbox
              checked={allChecked}
              indeterminate={selected.length > 0 && !allChecked}
              onChange={toggleAll}
              label={t("contentReview.selectedCount", { count: selected.length })}
            />
            {selected.length > 0 && (
              <Group gap="xs" wrap="wrap">
                {status !== "ignored" && (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconX size={14} />}
                    loading={actionMutation.isPending}
                    onClick={() => runAction(selected, "ignore")}
                  >
                    {t("contentReview.aigc.ignoreBtn")}
                  </Button>
                )}
                {status === "pending" && (
                  <Button
                    size="xs"
                    variant="light"
                    color="orange"
                    leftSection={<IconCheck size={14} />}
                    loading={actionMutation.isPending}
                    onClick={() => runAction(selected, "confirm")}
                  >
                    {t("contentReview.aigc.confirmBtn")}
                  </Button>
                )}
                {status !== "pending" && (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconArrowBackUp size={14} />}
                    loading={actionMutation.isPending}
                    onClick={() => runAction(selected, "reset")}
                  >
                    {t("contentReview.undoBtn")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconLock size={14} />}
                  loading={actionMutation.isPending}
                  onClick={() => runAction(selected, "move_to_vault")}
                >
                  {t("contentReview.moveToVaultBtn")}
                </Button>
                <Button
                  size="xs"
                  variant="light"
                  color="red"
                  leftSection={<IconTrash size={14} />}
                  loading={actionMutation.isPending}
                  onClick={() => runAction(selected, "trash")}
                >
                  {t("contentReview.trashBtn")}
                </Button>
              </Group>
            )}
          </Group>
        )}

        {isError ? (
          <ReviewErrorAlert retrying={isFetching} onRetry={() => void refetch()} />
        ) : !isLoading && items.length === 0 ? (
          <Alert icon={<IconRobot size={16} />} variant="light">
            {t("contentReview.aigc.empty")}
          </Alert>
        ) : (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="md">
              {items.map(item => (
                <AigcItemCard
                  key={item.image_hash}
                  item={item}
                  status={status}
                  checked={selected.includes(item.image_hash)}
                  onToggle={toggleItem}
                  onAction={runAction}
                />
              ))}
            </SimpleGrid>
            <ReviewPaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              hasMore={hasMore}
              isFetching={isFetching}
              onPageChange={nextPage => {
                setPage(nextPage);
                setSelected([]);
              }}
            />
          </>
        )}
      </PageBody>
    </>
  );
}
