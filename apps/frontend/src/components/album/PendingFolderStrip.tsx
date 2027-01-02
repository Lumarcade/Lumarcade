import { folderKeys, photoGridKeys, Photoset, type PendingFolderItem } from "@librephotos/api-client";
import { ActionIcon, Badge, Group, Image, Modal, SimpleGrid, Stack, Text, Tooltip } from "@mantine/core";
import { IconClock, IconPhoto, IconPlayerPlay, IconRefresh, IconVideo } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePendingFolderItemsQuery } from "../../api_client/folders/hooks/usePendingFolderItemsQuery";
import { serverAddress } from "../../api_client/urls";
import { parseInstant } from "../../util/dateUtils";
import { isPrivateDoor } from "../../util/privateDoor";
import { ContentCard } from "../common/surfaces/ContentCard";
import { Panel } from "../common/surfaces/Panel";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIdx]}`;
}

function formatMtime(iso: string): string {
  const dt = parseInstant(iso);
  return dt.isValid ? dt.toFormat("yyyy-MM-dd HH:mm") : iso;
}

export function pendingStreamUrl(filePath: string): string {
  return `${serverAddress}/api/windows/folders/pending/stream/?path=${encodeURIComponent(filePath)}`;
}

export function PendingFolderStrip({ folderPath }: Readonly<{ folderPath: string }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data, isFetching, refetch } = usePendingFolderItemsQuery(folderPath);
  const [previewItem, setPreviewItem] = useState<PendingFolderItem | null>(null);
  const previousIdsRef = useRef<Set<string>>(new Set());

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const totalCount = data?.total ?? items.length;

  useEffect(() => {
    const currentIds = new Set(items.map(item => item.id));
    const hadItems = previousIdsRef.current;
    let ingestedAny = false;
    for (const prevId of hadItems) {
      if (!currentIds.has(prevId)) {
        ingestedAny = true;
        break;
      }
    }
    previousIdsRef.current = currentIds;

    if (ingestedAny) {
      void queryClient.invalidateQueries({ queryKey: photoGridKeys.dateAlbumLists(Photoset.NONE) });
      void queryClient.invalidateQueries({ queryKey: folderKeys.all });
    }
  }, [items, queryClient]);

  if (isPrivateDoor() || items.length === 0) {
    return null;
  }

  return (
    <>
      <ContentCard p="sm" mt="sm" data-testid="pending-folder-strip">
        <Stack gap="xs">
          <Group justify="space-between" align="center">
            <Group gap="xs">
              <IconClock size={16} />
              <Text size="sm" fw={600}>
                {t("pendingFolder.title", { count: totalCount })}
              </Text>
              {data?.truncated && (
                <Badge size="xs" variant="light" color="gray">
                  {t("pendingFolder.truncatedTotal", { shown: items.length, total: totalCount })}
                </Badge>
              )}
            </Group>
            <Tooltip label={t("pendingFolder.refresh")}>
              <ActionIcon
                variant="subtle"
                size="sm"
                loading={isFetching}
                aria-label={t("pendingFolder.refresh")}
                onClick={() => void refetch()}
              >
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
          </Group>

          <Text size="xs" c="dimmed">
            {t("pendingFolder.subtitle")}
          </Text>

          <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="xs">
            {items.map(item => {
              const clickable = !item.is_writing;
              return (
                <Panel
                  key={item.id}
                  p="xs"
                  data-testid={`pending-item-${item.id}`}
                  onClick={clickable ? () => setPreviewItem(item) : undefined}
                  style={{ cursor: clickable ? "pointer" : "default" }}
                >
                  <Group justify="space-between" wrap="nowrap" gap="xs">
                    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                      {item.kind === "video" ? <IconVideo size={18} /> : <IconPhoto size={18} />}
                      <Stack gap={2} style={{ minWidth: 0 }}>
                        <Text size="xs" fw={500} truncate="end" title={item.name}>
                          {item.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatFileSize(item.size)} · {formatMtime(item.mtime)}
                        </Text>
                      </Stack>
                    </Group>
                    <Group gap={4} wrap="nowrap">
                      <Badge size="xs" variant="light" color={item.is_writing ? "orange" : undefined}>
                        {item.is_writing ? t("pendingFolder.writing") : t("pendingFolder.pending")}
                      </Badge>
                      {clickable && item.kind === "video" && <IconPlayerPlay size={14} />}
                    </Group>
                  </Group>
                </Panel>
              );
            })}
          </SimpleGrid>
        </Stack>
      </ContentCard>

      <Modal
        opened={previewItem !== null}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.name ?? ""}
        size="xl"
        centered
      >
        {previewItem && (
          <Stack gap="xs">
            {previewItem.kind === "video" ? (
              <video
                src={pendingStreamUrl(previewItem.path)}
                controls
                autoPlay
                playsInline
                style={{ width: "100%", maxHeight: "75vh" }}
              />
            ) : (
              <Image src={pendingStreamUrl(previewItem.path)} alt={previewItem.name} fit="contain" mah="75vh" />
            )}
            <Text size="xs" c="dimmed">
              {formatFileSize(previewItem.size)} · {formatMtime(previewItem.mtime)}
            </Text>
          </Stack>
        )}
      </Modal>
    </>
  );
}
