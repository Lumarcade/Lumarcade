/**
 * 增量备份（1.6.0.55，学 Immich 的备份页）。
 *
 * 手机上从相册多选照片后，先把每个文件算哈希并向服务器问一次「库里有吗」，
 * 选完就告诉你「40 张里 12 张是新的」，只传新的——而不是让整个队列跑一遍、
 * 最后才发现一半是重复的。PWA 无法读到手机相册列表，所以「选」这一步仍然由
 * 用户完成；这是浏览器能做的极限。
 */
import { Button, Group, Progress, Select, Stack, Text, TextInput } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetchUserAlbumsQuery } from "../../api_client/albums/hooks";
import { useCurrentUserSelfDetailsQuery } from "../../api_client/user/hooks/useCurrentUserSelfDetailsQuery";
import { ContentCard } from "../common/surfaces/ContentCard";
import { PageBody } from "../PageBody";
import { PageHeader } from "../PageHeader";
import { CaptureButtons } from "./CaptureButtons";
import { filesFromInput } from "./droppedFiles";
import type { PreflightProgress, PreflightResult } from "./preflight";
import { preflight } from "./preflight";
import { UPLOAD_ACCEPT } from "./uploadAccept";
import type { UploadAlbumTarget } from "./useUploadQueue";
import { useUploadQueue } from "./useUploadQueue";

/** Rough size of the files about to go up, in whole megabytes. */
function megabytes(files: readonly File[]): number {
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  return Math.max(1, Math.round(bytes / (1024 * 1024)));
}

function BatchProgress({
  queue,
  already,
  again,
}: Readonly<{ queue: ReturnType<typeof useUploadQueue>; already: number; again: () => void }>) {
  const { t } = useTranslation();
  const done = queue.items.filter(item => item.status === "done").length;
  const failed = queue.items.filter(item => item.status === "error").length;
  const total = queue.items.length;
  const duplicates = queue.items.filter(item => item.status === "duplicate").length;
  const skipped = already + duplicates;
  const active = queue.items.find(item => item.status === "uploading" || item.status === "hashing");
  const percent = total
    ? ((already + done + failed + duplicates + Math.min(99, active?.progress ?? 0) / 100) / (total + already)) * 100
    : 0;

  return (
    <>
      <Text size="sm" role="status">
        {t("wave.progress", { done, total: total + already, skipped, failed })}
      </Text>
      <Progress mt="sm" size="sm" value={percent} color={failed ? "orange" : undefined} />
      {active && (
        <Text size="sm" truncate>
          {active.file.name} ·{" "}
          {active.status === "hashing"
            ? t("upload.status.hashing")
            : t("upload.status.uploading_percent", { percent: active.progress })}
        </Text>
      )}
      {queue.items
        .filter(item => item.status === "error")
        .map(item => (
          <Group key={item.id} wrap="nowrap" mt="xs">
            <Text flex={1} truncate size="sm">
              {item.file.name}
            </Text>
            <Button variant="light" onClick={() => queue.retry([item.id])}>
              {t("upload.retry")}
            </Button>
          </Group>
        ))}
      <Group mt="md">
        {failed > 1 && (
          <Button
            variant="light"
            onClick={() => queue.retry(queue.items.filter(item => item.status === "error").map(item => item.id))}
          >
            {t("backup.retryfailed")}
          </Button>
        )}
        {!queue.isUploading && <Button onClick={again}>{t("backup.again")}</Button>}
        <Button component={Link} to="/photos" variant="light">
          {t("backup.openphotos")}
        </Button>
      </Group>
    </>
  );
}

export function BackupPageContent() {
  const { t } = useTranslation();
  const queue = useUploadQueue();
  const albums = useFetchUserAlbumsQuery();
  const user = useCurrentUserSelfDetailsQuery();
  const picker = useRef<HTMLInputElement | null>(null);
  const folderPicker = useRef<HTMLInputElement | null>(null);

  const [chosen, setChosen] = useState<File[] | null>(null);
  const [progress, setProgress] = useState<PreflightProgress | null>(null);
  const [result, setResult] = useState<PreflightResult | null>(null);
  const [albumId, setAlbumId] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [started, setStarted] = useState(false);

  const albumOptions = (albums.data ?? []).map(album => ({ value: String(album.id), label: album.title }));
  const album: UploadAlbumTarget | undefined =
    albumId === null
      ? undefined
      : albumOptions
          .filter(option => option.value === albumId)
          .map(option => ({ id: Number(option.value), title: option.label }))[0];

  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const chooseFiles = (files: File[]) => {
    const userId = user.data?.id;
    if (!files.length || userId === undefined) return;
    const ticket = ++generation.current;
    const isCancelled = () => ticket !== generation.current;
    setChosen(files);
    setResult(null);
    setStarted(false);
    setProgress({ done: 0, total: files.length, existing: 0 });
    void preflight(files, userId, {
      isCancelled,
      onProgress: next => {
        if (!isCancelled()) setProgress(next);
      },
    }).then(next => {
      if (!isCancelled()) setResult(next);
    });
  };
  const [checking, setChecking] = useState<number | null>(null);
  const recheck = async (file: File, index: number, previous: PreflightResult) => {
    if (!user.data) return;
    setChecking(index);
    const next = await preflight([file], user.data.id);
    setChecking(null);
    if (!next.failed.length)
      setResult({
        fresh: [...previous.fresh, ...next.fresh],
        existing: [...previous.existing, ...next.existing],
        failed: previous.failed.filter((_, i) => i !== index),
      });
  };
  const start = () => {
    if (result === null || result.fresh.length === 0) return;
    queue.start(result.fresh, album, folder.trim() || undefined);
    setStarted(true);
  };

  return (
    <>
      <PageHeader title={t("backup.title")} subtitle={t("backup.subtitle")} />
      <PageBody>
        <Stack gap="md">
          <ContentCard padding="md">
            <input
              ref={picker}
              type="file"
              accept={Object.keys(UPLOAD_ACCEPT).join(",")}
              multiple
              hidden
              data-testid="backup-input"
              onChange={event => {
                chooseFiles(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = "";
              }}
            />
            {started ? (
              <BatchProgress
                queue={queue}
                already={result?.existing.length ?? 0}
                again={() => {
                  queue.reset();
                  setStarted(false);
                  setChosen(null);
                  setProgress(null);
                  setResult(null);
                }}
              />
            ) : result === null ? (
              <>
                <Text size="sm" c="dimmed">
                  {chosen === null
                    ? t("backup.hint")
                    : t("backup.checking", { done: progress?.done ?? 0, total: progress?.total ?? 0 })}
                </Text>
                {chosen !== null && (progress?.existing ?? 0) > 0 && (
                  <Text size="xs" c="dimmed" mt={4}>
                    {t("wave.skipped", { number: progress?.existing })}
                  </Text>
                )}
                {chosen !== null && (
                  <Progress
                    mt="sm"
                    size="sm"
                    value={progress && progress.total > 0 ? (progress.done / progress.total) * 100 : 0}
                  />
                )}
                <Group mt="md">
                  <CaptureButtons onFiles={chooseFiles} disabled={chosen !== null || !user.data} />
                </Group>
                <Group mt="md">
                  <Button onClick={() => picker.current?.click()} disabled={!user.data} loading={chosen !== null}>
                    {t("backup.choose")}
                  </Button>
                  {/* 选一个文件夹：手机/读卡器里通常是 DCIM/日期 这种嵌套目录（1.6.0.78） */}
                  <Button
                    variant="light"
                    onClick={() => folderPicker.current?.click()}
                    disabled={!user.data}
                    loading={chosen !== null}
                  >
                    {t("backup.choosefolder")}
                  </Button>
                  <input
                    ref={folderPicker}
                    type="file"
                    multiple
                    hidden
                    onChange={event => {
                      chooseFiles(filesFromInput(event.currentTarget));
                      event.currentTarget.value = "";
                    }}
                    {...{ webkitdirectory: "true", directory: "true" }}
                    data-testid="backup-folder-input"
                  />
                </Group>
              </>
            ) : (
              <>
                {result.fresh.length > 0 ? (
                  <Text size="sm">
                    {t("backup.summary", {
                      total: chosen?.length ?? 0,
                      existing: result.existing.length,
                      fresh: result.fresh.length,
                      size: megabytes(result.fresh),
                    })}
                  </Text>
                ) : result.failed.length === 0 ? (
                  <Text size="sm">{t("backup.nonew", { total: chosen?.length ?? 0 })}</Text>
                ) : (
                  <Text size="sm">{t("wave.skipped", { number: result.existing.length })}</Text>
                )}
                {result.failed.length > 0 && (
                  <Stack gap="xs">
                    <Text size="sm" c="orange">
                      {t("wave.checkFailed", { number: result.failed.length })}
                    </Text>
                    {result.failed.map((file, index) => (
                      <Group key={file.name + file.size + file.lastModified + file.webkitRelativePath} wrap="nowrap">
                        <Text truncate flex={1}>
                          {file.name}
                        </Text>
                        <Button
                          loading={checking === index}
                          disabled={checking !== null}
                          variant="light"
                          onClick={() => void recheck(file, index, result)}
                        >
                          {t("upload.retry")}
                        </Button>
                      </Group>
                    ))}
                  </Stack>
                )}
                <Select
                  mt="sm"
                  label={t("backup.album")}
                  placeholder={t("backup.noalbum")}
                  data={albumOptions}
                  value={albumId}
                  onChange={setAlbumId}
                  searchable
                  clearable
                  comboboxProps={{ withinPortal: false }}
                />
                <TextInput
                  mt="sm"
                  label={t("backup.folder")}
                  placeholder="2026-06"
                  value={folder}
                  onChange={event => setFolder(event.currentTarget.value)}
                />
                <Group mt="md">
                  <Button onClick={start} disabled={checking !== null || result.fresh.length === 0}>
                    {t("backup.upload", { count: result.fresh.length })}
                  </Button>
                  <Button disabled={checking !== null} variant="default" onClick={() => picker.current?.click()}>
                    {t("backup.again")}
                  </Button>
                </Group>
              </>
            )}
          </ContentCard>
        </Stack>
      </PageBody>
    </>
  );
}
