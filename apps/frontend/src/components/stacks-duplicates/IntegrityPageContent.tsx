import { ActionIcon, Badge, Button, Group, SimpleGrid, Stack, Table, Text, Tooltip } from "@mantine/core";
import { IconAlertTriangle, IconCircleCheck, IconExternalLink, IconRefresh, IconTrash } from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useIntegrityReportQuery } from "../../api_client/integrity/hooks";
import { useScanPhotosMutation } from "../../api_client/jobs/hooks";
import { useMarkPhotosDeletedMutation } from "../../api_client/photos/hooks";
import { ListEmptyState } from "../common/ListEmptyState";
import { PageLoader } from "../common/PageLoader";
import { ContentCard } from "../common/surfaces/ContentCard";
import { useListFailure } from "../common/useListFailure";
import { VideoDateRepair } from "./VideoDateRepair";

function getDisplayFileName(path: string | null): string | null {
  if (!path) return null;
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/**
 * What is missing from the library (1.6.0.41): a photo with no file row, no big
 * thumbnail or no codec is a grey square or a broken card, and until now nothing
 * said how many there were. The counts come from rows; checking the files on disk
 * is a different job.
 */
export function IntegrityPageContent() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const query = useIntegrityReportQuery();
  const { data, isPending, isFetching, refetch } = query;
  const scanPhotos = useScanPhotosMutation();
  const markDeleted = useMarkPhotosDeletedMutation();
  const failure = useListFailure(query);

  if (isPending) {
    return <PageLoader />;
  }
  if (failure || !data) {
    return (
      <ListEmptyState failure={failure} title={t("integrity.error")} description={t("integrity.errordescription")} />
    );
  }

  const missingFileHashes = data.entries
    .filter(entry => entry.reasons.includes("missing_file"))
    .map(entry => entry.image_hash);

  const handleTrashHashes = (hashes: string[]) => {
    if (hashes.length === 0) return;
    markDeleted.mutate(
      { image_hashes: hashes, deleted: true },
      {
        onSuccess: () => {
          void refetch();
        },
      }
    );
  };

  const counts = [
    { key: "no_file", value: data.no_file, severity: "red" },
    { key: "no_thumbnail", value: data.no_thumbnail, severity: "orange" },
    { key: "unprobed_videos", value: data.unprobed_videos, severity: "orange" },
    { key: "no_metadata", value: data.no_metadata, severity: "gray" },
  ] as const;

  return (
    <Stack gap="lg">
      <VideoDateRepair />
      <ContentCard padding="md">
        <Group gap="xs" align="center">
          {data.broken === 0 ? (
            <IconCircleCheck size={20} color="var(--mantine-color-green-6)" />
          ) : (
            <IconAlertTriangle size={20} color="var(--mantine-color-orange-6)" />
          )}
          <Text fw={600}>
            {data.broken === 0
              ? t("integrity.allgood", { total: data.total })
              : t("integrity.summary", { count: data.broken, total: data.total })}
          </Text>
        </Group>
        <Text size="sm" c="dimmed" mt={6}>
          {t("integrity.description")}
        </Text>
        {data.broken > 0 && (
          <>
            <Text size="sm" c="dimmed" mt={6}>
              {t("integrity.actionHint")}
            </Text>
            <Group gap="xs" mt="sm" wrap="wrap">
              <Button
                size="xs"
                variant="light"
                leftSection={<IconRefresh size={14} />}
                loading={scanPhotos.isPending}
                onClick={() => scanPhotos.mutate()}
              >
                {t("integrity.rescanFix")}
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  void navigate({ to: "/library" });
                }}
              >
                {t("integrity.openLibrary")}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                loading={isFetching}
                onClick={() => {
                  void refetch();
                }}
              >
                {t("integrity.refresh")}
              </Button>
              {missingFileHashes.length > 0 && (
                <Button
                  size="xs"
                  variant="light"
                  color="red"
                  leftSection={<IconTrash size={14} />}
                  loading={markDeleted.isPending}
                  onClick={() => handleTrashHashes(missingFileHashes)}
                >
                  {t("integrity.trashMissingFiles", { count: missingFileHashes.length })}
                </Button>
              )}
            </Group>
          </>
        )}
      </ContentCard>

      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        {counts.map(count => (
          <ContentCard key={count.key} padding="sm">
            <Text size="xs" c="dimmed">
              {t(`integrity.${count.key}`)}
            </Text>
            <Badge size="lg" variant="light" color={count.severity} mt={4}>
              {count.value}
            </Badge>
          </ContentCard>
        ))}
      </SimpleGrid>

      {data.entries.length > 0 && (
        <ContentCard padding={0}>
          <Table.ScrollContainer minWidth={320} type="native">
            <Table highlightOnHover verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("integrity.photo")}</Table.Th>
                  <Table.Th>{t("integrity.problem")}</Table.Th>
                  <Table.Th ta="right">{t("integrity.actions")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.entries.map(entry => {
                  const fileName = getDisplayFileName(entry.path);
                  return (
                    <Table.Tr key={entry.image_hash}>
                      <Table.Td>
                        <Tooltip label={entry.path ?? t("integrity.nofile")}>
                          <Stack gap={2} maw={320}>
                            <Text size="xs" fw={500} lineClamp={1}>
                              {fileName ?? entry.image_hash}
                            </Text>
                            {fileName && (
                              <Text size="xs" c="dimmed" ff="monospace" lineClamp={1}>
                                {entry.image_hash}
                              </Text>
                            )}
                          </Stack>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          {entry.reasons.map(reason => (
                            <Badge key={reason} size="xs" variant="light" color={entry.video ? "orange" : "gray"}>
                              {t(`integrity.reason.${reason}`)}
                            </Badge>
                          ))}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Group gap="xs" justify="flex-end" wrap="nowrap">
                          {entry.path && (
                            <Tooltip label={t("integrity.viewItem")}>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                aria-label={t("integrity.viewItem")}
                                onClick={() => {
                                  void navigate({ to: "/photo/$id", params: { id: entry.image_hash } });
                                }}
                              >
                                <IconExternalLink size={14} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Tooltip label={t("integrity.moveToTrash")}>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="red"
                              aria-label={t("integrity.moveToTrash")}
                              loading={markDeleted.isPending}
                              onClick={() => handleTrashHashes([entry.image_hash])}
                            >
                              <IconTrash size={14} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {data.broken > data.entries.length && (
            <Text size="xs" c="dimmed" p="sm">
              {t("integrity.listed", { listed: data.entries.length, total: data.broken })}
            </Text>
          )}
        </ContentCard>
      )}
    </Stack>
  );
}
