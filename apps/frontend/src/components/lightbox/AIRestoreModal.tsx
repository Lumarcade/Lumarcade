import type { AIRestoreConfig, AIRestoreRegion, Photo } from "@librephotos/api-client";
import { Alert, Button, Group, Modal, Progress, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { IconCheck, IconSparkles } from "@tabler/icons-react";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAIRestoreJobQuery, useStartAIRestoreMutation } from "../../api_client/server/useAIRestore";
import { AIRestoreRegionCanvas } from "./AIRestoreRegionCanvas";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  photo: Photo;
  config: AIRestoreConfig;
  onPhotoSelect?: (photoId: string) => void;
}>;

const DEFAULT_REGION: AIRestoreRegion = { left: 0.2, top: 0.2, right: 0.8, bottom: 0.8 };

const VIDEO_PRESETS = [
  { label: "快速预览", resolution: "512", frames: "49" },
  { label: "均衡修复", resolution: "512", frames: "97" },
  { label: "高清长段", resolution: "768", frames: "121" },
] as const;

const PHOTO_PRESETS = [
  { label: "标准 512×512", resolution: "512" },
  { label: "高清 768×768", resolution: "768" },
] as const;

export function AIRestoreModal({ opened, onClose, photo, config, onPhotoSelect }: Props) {
  const { t } = useTranslation();
  const isVideo = Boolean(photo.video);
  const [region, setRegion] = useState<AIRestoreRegion>(DEFAULT_REGION);
  const [resolution, setResolution] = useState(String(config.default_resolution || 512));
  const [frames, setFrames] = useState(String(config.default_frames || 121));
  const [startTime, setStartTime] = useState(0);
  const [prompt, setPrompt] = useState(config.default_prompt || "");
  const [jobId, setJobId] = useState<string | null>(null);

  const startMutation = useStartAIRestoreMutation();
  const jobQuery = useAIRestoreJobQuery(jobId);

  useEffect(() => {
    if (!opened) return;
    setRegion(DEFAULT_REGION);
    setResolution(String(config.default_resolution || 512));
    setFrames(String(config.default_frames || 121));
    setPrompt(config.default_prompt || "");
    setStartTime(0);
    setJobId(null);
    startMutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset modal state only when opened or photo changes
  }, [opened, photo.image_hash]);

  const job = jobQuery.data;
  const isRunning = Boolean(jobId && (!job || !job.finished));
  const progressPct =
    job && job.progress_target > 0 ? Math.min(100, Math.round((job.progress_current / job.progress_target) * 100)) : 0;
  const restoredHash = job?.result?.restored_image_hash ?? null;

  const handleSubmit = () => {
    startMutation.mutate(
      {
        image_hash: photo.image_hash,
        region,
        resolution: Number(resolution),
        frames: isVideo ? Number(frames) : 1,
        fps: config.default_fps || 24,
        start_time: isVideo ? startTime : 0,
        prompt,
        negative_prompt: config.default_negative_prompt,
      },
      {
        onSuccess: res => {
          setJobId(res.job_id);
        },
      }
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      withinPortal={false}
      centered
      title={
        <Group gap="xs">
          <IconSparkles size={18} />
          <Text fw={600}>{t("airestore.modalTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="md">
        <AIRestoreRegionCanvas
          imageHash={photo.image_hash}
          isVideo={isVideo}
          videoPlaybackType={photo.video_playback_type}
          region={region}
          onChangeRegion={setRegion}
          startTime={startTime}
          onChangeStartTime={setStartTime}
        />

        <Group gap="xs" wrap="wrap">
          <Text size="xs" c="dimmed">
            常用预设：
          </Text>
          {isVideo
            ? VIDEO_PRESETS.map(preset => (
                <Button
                  key={preset.label}
                  size="compact-xs"
                  variant={resolution === preset.resolution && frames === preset.frames ? "filled" : "light"}
                  disabled={isRunning}
                  onClick={() => {
                    setResolution(preset.resolution);
                    setFrames(preset.frames);
                  }}
                >
                  {preset.label}
                </Button>
              ))
            : PHOTO_PRESETS.map(preset => (
                <Button
                  key={preset.label}
                  size="compact-xs"
                  variant={resolution === preset.resolution ? "filled" : "light"}
                  disabled={isRunning}
                  onClick={() => setResolution(preset.resolution)}
                >
                  {preset.label}
                </Button>
              ))}
        </Group>

        <Group gap="md" wrap="wrap" align="flex-end">
          <Stack gap={4}>
            <Text size="xs" fw={500}>
              {t("airestore.resolutionLabel")}
            </Text>
            <SegmentedControl
              size="xs"
              value={resolution}
              disabled={isRunning}
              onChange={setResolution}
              data={[
                { value: "512", label: "512×512" },
                { value: "768", label: "768×768" },
              ]}
            />
          </Stack>

          {isVideo && (
            <Stack gap={4}>
              <Text size="xs" fw={500}>
                {t("airestore.framesLabel")}
              </Text>
              <SegmentedControl
                size="xs"
                value={frames}
                disabled={isRunning}
                onChange={setFrames}
                data={[
                  { value: "49", label: "49f (~2s)" },
                  { value: "97", label: "97f (~4s)" },
                  { value: "121", label: "121f (~5s)" },
                ]}
              />
            </Stack>
          )}
        </Group>

        <TextInput
          label={t("airestore.promptLabel")}
          value={prompt}
          disabled={isRunning}
          onChange={e => setPrompt(e.currentTarget.value)}
        />

        {startMutation.isError && (
          <Alert color="red" title={t("airestore.submitFailed")}>
            {startMutation.error instanceof Error ? startMutation.error.message : t("airestore.submitFailed")}
          </Alert>
        )}

        {job && (
          <Stack gap={6}>
            <Group justify="space-between">
              <Text size="xs" fw={500}>
                {job.progress_step || t("airestore.processing")}
              </Text>
              <Text size="xs" c="dimmed">
                {progressPct}%
              </Text>
            </Group>
            <Progress value={progressPct} animated={!job.finished} />
            {job.failed && (
              <Alert color="red" title={t("airestore.jobFailed")}>
                {job.error || job.result?.error || t("airestore.jobFailed")}
              </Alert>
            )}
            {job.finished && !job.failed && !job.cancelled && (
              <Alert icon={<IconCheck size={16} />} title={t("airestore.jobDone")}>
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Text size="xs">{t("airestore.savedNonDestructive")}</Text>
                  {restoredHash && onPhotoSelect && (
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() => {
                        onPhotoSelect(restoredHash);
                        onClose();
                      }}
                    >
                      {t("airestore.openResult")}
                    </Button>
                  )}
                </Group>
              </Alert>
            )}
          </Stack>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t("close")}
          </Button>
          <Button
            leftSection={<IconSparkles size={16} />}
            loading={startMutation.isPending || isRunning}
            onClick={handleSubmit}
          >
            {t("airestore.startRestore")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
