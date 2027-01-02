import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

export function ReviewErrorAlert({ onRetry, retrying }: Readonly<{ onRetry: () => void; retrying: boolean }>) {
  const { t } = useTranslation();
  return (
    <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />} data-testid="review-error-alert">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{t("contentReview.loadError")}</Text>
        <Button size="xs" variant="light" color="red" loading={retrying} onClick={onRetry}>
          {t("contentReview.retryBtn")}
        </Button>
      </Stack>
    </Alert>
  );
}

export function ReviewPaginationBar({
  page,
  pageSize,
  total,
  hasMore,
  isFetching,
  onPageChange,
}: Readonly<{
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  isFetching: boolean;
  onPageChange: (nextPage: number) => void;
}>) {
  const { t } = useTranslation();
  if (page <= 1 && !hasMore && total <= pageSize) return null;

  const totalPages = Math.max(page + (hasMore ? 1 : 0), Math.ceil(total / pageSize), 1);

  return (
    <Group justify="space-between" wrap="wrap" gap="xs" pt="xs">
      <Text size="xs" c="dimmed">
        {t("contentReview.paginationSummary", { page, totalPages, total })}
      </Text>
      <Group gap="xs">
        <Button
          size="xs"
          variant="default"
          disabled={page <= 1 || isFetching}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          {t("contentReview.prevPage")}
        </Button>
        <Button size="xs" variant="default" disabled={!hasMore || isFetching} onClick={() => onPageChange(page + 1)}>
          {t("contentReview.nextPage")}
        </Button>
      </Group>
    </Group>
  );
}
