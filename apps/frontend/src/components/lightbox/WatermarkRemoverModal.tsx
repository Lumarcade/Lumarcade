import { endpoints, photoGridKeys, useApiClient, type WatermarkRegion } from "@librephotos/api-client";
import { Badge, Button, Group, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconEraser } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOptionalComponentsQuery } from "../../api_client/admin/hooks/useOptionalComponents";
import { mediaUrl as buildMediaUrl } from "../../api_client/media/mediaUrl";
import { OptionalComponentModal } from "../settings/OptionalComponentModal";
import {
  drawOverlay,
  WatermarkAlerts,
  WatermarkCanvasStage,
  WatermarkToolbar,
  type Stroke,
  type StrokePoint,
} from "./WatermarkCanvasStage";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  imageHash: string;
  filename?: string;
  onPhotoSelect?: (imageHash: string) => void;
}>;

const MAX_CANVAS_W = 860;
const MAX_CANVAS_H = 520;

export function WatermarkRemoverModal({ opened, onClose, imageHash, filename, onPhotoSelect }: Props) {
  const { t } = useTranslation();
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { data: components } = useOptionalComponentsQuery();
  const watermarkComponent = components?.find(c => c.id === "watermark_remover") ?? null;
  const lamaInstalled = watermarkComponent?.status === "installed";

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [brushSize, setBrushSize] = useState(28);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [regions, setRegions] = useState<WatermarkRegion[]>([]);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 420 });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<"before" | "after">("after");
  const [engineUsed, setEngineUsed] = useState<"lama_onnx" | "opencv_fast" | null>(null);
  const [savedFilename, setSavedFilename] = useState<string | null>(null);
  const [savedHash, setSavedHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [componentModalOpen, componentModal] = useDisclosure(false);

  const mediaUrl = buildMediaUrl.bigThumbnail(imageHash);

  useEffect(() => {
    if (!opened) return;
    setStrokes([]);
    setRegions([]);
    setPreviewUrl(null);
    setCompareMode("after");
    setEngineUsed(null);
    setSavedFilename(null);
    setSavedHash(null);
    setErrorMsg(null);
  }, [opened, imageHash]);

  const redrawMask = useCallback((nextStrokes: Stroke[], nextRegions: WatermarkRegion[]) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) drawOverlay(ctx, canvas.width, canvas.height, nextStrokes, nextRegions);
  }, []);

  useEffect(() => {
    redrawMask(strokes, regions);
  }, [strokes, regions, canvasSize, redrawMask]);

  const handleImageLoad = () => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const scale = Math.min(1, MAX_CANVAS_W / img.naturalWidth, MAX_CANVAS_H / img.naturalHeight);
    setCanvasSize({
      width: Math.max(120, Math.round(img.naturalWidth * scale)),
      height: Math.max(90, Math.round(img.naturalHeight * scale)),
    });
  };

  const toNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    drawingRef.current = true;
    setPreviewUrl(null);
    setErrorMsg(null);
    setStrokes(prev => [...prev, { points: [pt], radius: brushSize }]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    setStrokes(prev => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      return [...prev.slice(0, -1), { points: [...last.points, pt], radius: last.radius }];
    });
  };

  const hasMask = strokes.length > 0 || regions.length > 0;

  const handleAutoDetect = async () => {
    setErrorMsg(null);
    setPreviewUrl(null);
    setIsDetecting(true);
    try {
      const res = await endpoints.detectPhotoWatermark(client, imageHash);
      setRegions(res.regions);
      if (res.regions.length === 0) setErrorMsg(t("watermark.noAutoDetected"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("watermark.detectFailed"));
    } finally {
      setIsDetecting(false);
    }
  };

  const runRemove = async (save: boolean) => {
    if (!hasMask) {
      setErrorMsg(t("watermark.emptyMaskHint"));
      return;
    }
    setErrorMsg(null);
    if (save) setIsSaving(true);
    else setIsProcessing(true);
    try {
      const canvas = canvasRef.current;
      const maskPng =
        strokes.length > 0 && canvas && typeof canvas.toDataURL === "function" ? canvas.toDataURL("image/png") : "";
      const res = await endpoints.removePhotoWatermark(client, imageHash, {
        mask_png_base64: maskPng,
        regions,
        mode: lamaInstalled ? "auto" : "fast",
        save,
      });
      setPreviewUrl(res.preview_data_url);
      setEngineUsed(res.engine_used);
      setCompareMode("after");
      if (save && res.saved) {
        setSavedFilename(res.output_filename);
        setSavedHash(res.new_image_hash);
        await queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("watermark.processFailed"));
    } finally {
      setIsProcessing(false);
      setIsSaving(false);
    }
  };

  const titleNode = (
    <Group gap="xs">
      <IconEraser size={18} />
      <Text fw={600}>{t("watermark.modalTitle")}</Text>
      {filename && (
        <Text size="xs" c="dimmed" truncate maw={280}>
          {filename}
        </Text>
      )}
    </Group>
  );

  return (
    <>
      <Modal opened={opened} onClose={onClose} size="xl" centered title={titleNode}>
        <Stack gap="sm">
          <WatermarkAlerts
            lamaInstalled={lamaInstalled}
            hasComponent={Boolean(watermarkComponent)}
            errorMsg={errorMsg}
            savedFilename={savedFilename}
            savedHash={savedHash}
            onOpenDownload={componentModal.open}
            onPhotoSelect={onPhotoSelect}
            onClose={onClose}
          />
          <WatermarkToolbar
            isDetecting={isDetecting}
            hasMask={hasMask}
            brushSize={brushSize}
            onBrushSizeChange={setBrushSize}
            onAutoDetect={() => void handleAutoDetect()}
            onUndo={() => {
              setPreviewUrl(null);
              if (strokes.length > 0) setStrokes(p => p.slice(0, -1));
              else setRegions(p => p.slice(0, -1));
            }}
            onClear={() => {
              setStrokes([]);
              setRegions([]);
              setPreviewUrl(null);
            }}
          />
          <WatermarkCanvasStage
            previewUrl={previewUrl}
            compareMode={compareMode}
            mediaUrl={mediaUrl}
            beforeAlt={t("watermark.beforeOriginal")}
            afterAlt={t("watermark.afterPreview")}
            canvasSize={canvasSize}
            maxHeight={MAX_CANVAS_H}
            imgRef={imgRef}
            canvasRef={canvasRef}
            onImageLoad={handleImageLoad}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={() => {
              drawingRef.current = false;
            }}
          />
          {previewUrl && (
            <Group justify="space-between" wrap="wrap" gap="xs">
              <SegmentedControl
                size="xs"
                value={compareMode}
                onChange={v => setCompareMode(v === "before" ? "before" : "after")}
                data={[
                  { label: t("watermark.beforeOriginal"), value: "before" },
                  { label: t("watermark.afterPreview"), value: "after" },
                ]}
                data-testid="watermark-compare-toggle"
              />
              {engineUsed && (
                <Badge
                  size="sm"
                  variant="light"
                  color={engineUsed === "lama_onnx" ? "green" : "gray"}
                  data-testid="watermark-engine-badge"
                >
                  {engineUsed === "lama_onnx" ? t("watermark.engineLama") : t("watermark.engineFast")}
                </Badge>
              )}
            </Group>
          )}
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="xs" c="dimmed">
              {t("watermark.nonDestructiveHint")}
            </Text>
            <Group gap="xs">
              <Button variant="subtle" color="gray" onClick={onClose}>
                {t("cancel")}
              </Button>
              <Button
                variant="light"
                loading={isProcessing}
                disabled={!hasMask}
                onClick={() => void runRemove(false)}
                data-testid="watermark-preview-btn"
              >
                {t("watermark.generatePreview")}
              </Button>
              <Button
                loading={isSaving}
                disabled={!hasMask}
                onClick={() => void runRemove(true)}
                data-testid="watermark-save-btn"
              >
                {t("watermark.saveCopy")}
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
      <OptionalComponentModal
        opened={componentModalOpen}
        onClose={componentModal.close}
        component={watermarkComponent}
      />
    </>
  );
}
