import type { NsfwReviewAction, ReviewItem } from "@librephotos/api-client";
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
import { IconArrowBackUp, IconEye, IconEyeOff, IconLock, IconShieldCheck, IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNsfwReviewActionMutation, useNsfwReviewQuery } from "../../api_client/review";
import { notification } from "../../service/notifications";
import { MediaThumbnail } from "../common/MediaThumbnail";
import { MediaCard } from "../common/surfaces/MediaCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";
import { ReviewErrorAlert, ReviewPaginationBar } from "./ReviewListControls";

const REVIEW_PAGE_SIZE = 40;

function NsfwItemCard({
  item,
  status,
  checked,
  isClear,
  onToggle,
  onToggleReveal,
  onAction,
}: Readonly<{
  item: ReviewItem;
  status: "pending" | "ignored";
  checked: boolean;
  isClear: boolean;
  onToggle: (hash: string) => void;
  onToggleReveal: (hash: string) => void;
  onAction: (hashes: string[], action: NsfwReviewAction) => void;
}>) {
  const { t } = useTranslation();
  const pct = Math.round((item.nsfw_score ?? 0) * 100);
  return (
    <MediaCard padding="xs">
      <MediaCard.Section
        pos="relative"
        style={{ overflow: "hidden", cursor: "pointer" }}
        onClick={() => onToggleReveal(item.image_hash)}
      >
        <Box
          h={180}
          data-blurred={isClear ? "false" : "true"}
          style={{
            overflow: "hidden",
            filter: isClear ? "none" : "blur(22px)",
            transform: isClear ? "none" : "scale(1.08)",
            transition: "filter 0.15s ease",
          }}
        >
          <MediaThumbnail imageHash={item.image_hash} size={180} fill video={item.video} alt={item.image_hash} />
        </Box>
        {!isClear && (
          <Box
            pos="absolute"
            inset={0}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(0,0,0,0.28)",
              color: "white",
              pointerEvents: "none",
            }}
          >
            <Stack gap={4} align="center">
              <IconEye size={20} />
              <Text size="xs" fw={600}>
                {t("contentReview.nsfw.tapToReveal")}
              </Text>
            </Stack>
          </Box>
        )}
        <Checkbox
          pos="absolute"
          top={8}
          left={8}
          checked={checked}
          onClick={e => e.stopPropagation()}
          onChange={() => onToggle(item.image_hash)}
          aria-label={t("contentReview.selectItem")}
        />
        <Badge pos="absolute" bottom={8} left={8} color={pct >= 90 ? "red" : "orange"} variant="filled" size="sm">
          {t("contentReview.nsfw.scoreBadge", { score: pct })}
        </Badge>
      </MediaCard.Section>

      <Group gap={6} mt="xs" wrap="wrap">
        <Button size="compact-xs" variant="filled" onClick={() => onAction([item.image_hash], "move_to_vault")}>
          {t("contentReview.vaultShort")}
        </Button>
        {status === "pending" ? (
          <Button size="compact-xs" variant="light" onClick={() => onAction([item.image_hash], "ignore")}>
            {t("contentReview.nsfw.ignoreShort")}
          </Button>
        ) : (
          <Button size="compact-xs" variant="light" onClick={() => onAction([item.image_hash], "reset")}>
            {t("contentReview.undoBtn")}
          </Button>
        )}
        <Button
          size="compact-xs"
          variant="subtle"
          leftSection={isClear ? <IconEyeOff size={12} /> : <IconEye size={12} />}
          onClick={() => onToggleReveal(item.image_hash)}
        >
          {isClear ? t("contentReview.nsfw.hideBtn") : t("contentReview.nsfw.revealBtn")}
        </Button>
      </Group>
    </MediaCard>
  );
}

export function NsfwReviewPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<"pending" | "ignored">("pending");
  const [threshold, setThreshold] = useState<string>("0.3");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const minScore = Number(threshold);
  const { data, isLoading, isFetching, isError, refetch } = useNsfwReviewQuery(
    minScore,
    status,
    page,
    REVIEW_PAGE_SIZE
  );
  const actionMutation = useNsfwReviewActionMutation();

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

  const toggleReveal = (hash: string) => {
    setRevealed(prev => ({ ...prev, [hash]: !prev[hash] }));
  };

  const runAction = (hashes: string[], action: NsfwReviewAction) => {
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
          notification.requestFailed(t("contentReview.nsfw.title"), t("contentReview.actionError"));
        },
      }
    );
  };

  return (
    <>
      <PageHeader title={t("contentReview.nsfw.title")} subtitle={t("contentReview.nsfw.subtitle")} />
      <PageBody gap="md">
        <Alert icon={<IconShieldCheck size={16} />} variant="light" color="gray">
          {t("contentReview.nsfw.blurNotice")}
        </Alert>

        <Group justify="space-between" wrap="wrap" gap="sm">
          <Tabs
            value={status}
            onChange={val => {
              if (val === "pending" || val === "ignored") {
                setStatus(val);
                setPage(1);
                setSelected([]);
                setRevealed({});
              }
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="pending">{t("contentReview.nsfw.tabPending")}</Tabs.Tab>
              <Tabs.Tab value="ignored">{t("contentReview.nsfw.tabIgnored")}</Tabs.Tab>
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
                setRevealed({});
              }}
              data={[
                { value: "0.3", label: "30%" },
                { value: "0.6", label: "60%" },
                { value: "0.9", label: "90%" },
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
                <Button
                  size="xs"
                  variant="filled"
                  leftSection={<IconLock size={14} />}
                  loading={actionMutation.isPending}
                  onClick={() => runAction(selected, "move_to_vault")}
                >
                  {t("contentReview.moveToVaultBtn")}
                </Button>
                {status === "pending" ? (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconX size={14} />}
                    loading={actionMutation.isPending}
                    onClick={() => runAction(selected, "ignore")}
                  >
                    {t("contentReview.nsfw.ignoreBtn")}
                  </Button>
                ) : (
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
              </Group>
            )}
          </Group>
        )}

        {isError ? (
          <ReviewErrorAlert retrying={isFetching} onRetry={() => void refetch()} />
        ) : !isLoading && items.length === 0 ? (
          <Alert icon={<IconShieldCheck size={16} />} variant="light">
            {t("contentReview.nsfw.empty")}
          </Alert>
        ) : (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="md">
              {items.map(item => (
                <NsfwItemCard
                  key={item.image_hash}
                  item={item}
                  status={status}
                  checked={selected.includes(item.image_hash)}
                  isClear={Boolean(revealed[item.image_hash])}
                  onToggle={toggleItem}
                  onToggleReveal={toggleReveal}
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
                setRevealed({});
              }}
            />
          </>
        )}
      </PageBody>
    </>
  );
}
