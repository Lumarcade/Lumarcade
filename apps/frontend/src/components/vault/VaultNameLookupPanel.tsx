import type { VaultItem } from "@librephotos/api-client";
import { Alert, Badge, Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconEye, IconLogout, IconSearch } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePullVaultItemMutation, useVaultNamesQuery } from "../../api_client/vault/hooks";
import { useFormatLocale } from "../../hooks/useFormatLocale";
import { formatPhotoDateTime } from "../../util/dateUtils";
import { formatFileSize } from "../../util/fileSize";
import { Panel } from "../common/surfaces/Panel";

const PAGE_SIZE = 100;

type Props = Readonly<{
  grant: string;
  albumId: number | null;
  movingOut: boolean;
  onMoveOut: (itemId: number) => void;
  onPulledItem: (item: VaultItem) => void;
}>;

/**
 * Pure-text name list & search for the private space: renders zero thumbnails or
 * media URLs until the user explicitly pulls one named item out for temporary viewing.
 */
export function VaultNameLookupPanel({ grant, albumId, movingOut, onMoveOut, onPulledItem }: Props) {
  const { t } = useTranslation();
  const locale = useFormatLocale();
  const [search, setSearch] = useState("");
  const [debounced] = useDebouncedValue(search, 200);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const names = useVaultNamesQuery(grant, debounced, albumId);
  const pull = usePullVaultItemMutation(grant, { reportsErrors: true });
  const rows = names.data?.results ?? [];
  const visibleRows = rows.slice(0, visibleCount);
  const hasMore = visibleCount < rows.length;

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [debounced, albumId]);

  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisibleCount(count => Math.min(rows.length, count + PAGE_SIZE));
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, rows.length]);

  const handlePull = (itemId: number) => {
    setPullingId(itemId);
    pull.mutate(itemId, {
      onSuccess: item => {
        onPulledItem(item);
      },
      onSettled: () => {
        setPullingId(null);
      },
    });
  };

  return (
    <Stack gap="sm">
      <Alert color="gray" variant="light">
        {t("vault.pullout.hint")}
      </Alert>

      <TextInput
        leftSection={<IconSearch size={16} />}
        placeholder={t("vault.pullout.searchPlaceholder")}
        value={search}
        onChange={event => setSearch(event.currentTarget.value)}
        aria-label={t("vault.pullout.searchPlaceholder")}
      />

      {names.isPending ? (
        <Text size="sm" c="dimmed">
          {t("vault.loading")}
        </Text>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {debounced.trim() ? t("vault.pullout.noMatch") : t("vault.emptySpace")}
        </Text>
      ) : (
        <Stack gap="xs">
          {visibleRows.map(entry => (
            <Panel key={entry.id}>
              <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                <Stack gap={2} flex="1 1 240px">
                  <Group gap="xs" wrap="wrap">
                    <Text size="sm" fw={500}>
                      {entry.name}
                    </Text>
                    <Badge size="xs" variant="light" color="gray">
                      {entry.media_type === "video" ? t("vault.pullout.video") : t("vault.pullout.photo")}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {formatFileSize(entry.size, locale)} · {formatPhotoDateTime(entry.created_at)}
                  </Text>
                </Stack>

                <Group gap="xs" wrap="nowrap">
                  <Button
                    size="compact-sm"
                    variant="light"
                    leftSection={<IconEye size={14} />}
                    loading={pull.isPending && pullingId === entry.id}
                    onClick={() => handlePull(entry.id)}
                  >
                    {t("vault.pullout.pullView")}
                  </Button>
                  <Button
                    size="compact-sm"
                    variant="default"
                    leftSection={<IconLogout size={14} />}
                    loading={movingOut}
                    onClick={() => onMoveOut(entry.id)}
                  >
                    {t("vault.moveOut")}
                  </Button>
                </Group>
              </Group>
            </Panel>
          ))}
          {hasMore && <div ref={sentinelRef} aria-hidden="true" style={{ height: 1 }} />}
        </Stack>
      )}
    </Stack>
  );
}
