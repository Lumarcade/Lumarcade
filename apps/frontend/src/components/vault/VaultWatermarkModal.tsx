import { endpoints, useApiClient, vaultKeys, type VaultItem, type WatermarkRegion } from "@librephotos/api-client";
import { Alert, Button, Group, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { IconCheck, IconEraser } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  drawOverlay,
  WatermarkCanvasStage,
  WatermarkToolbar,
  type Stroke,
  type StrokePoint,
} from "../lightbox/WatermarkCanvasStage";

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  item: VaultItem | null;
  grant: string;
}>;

const MAX_CANVAS_W = 820;
const MAX_CANVAS_H = 480;

export function VaultWatermarkModal({ opened, onClose, item, grant }: Props) {
  const { t } = useTranslation();
  const client = useApiClient();
  const queryClient = useQueryClient();

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [brushSize, setBrushSize] = useState(28);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [regions, setRegions] = useState<WatermarkRegion[]>([]);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 420 });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<"before" | "after">("after");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!opened) {
      setStrokes([]);
      setRegions([]);
      setPreviewUrl(null);
      setSavedName(null);
      setErrorMsg(null);
      return;
    }
    setStrokes([]);
    setRegions([]);
    setPreviewUrl(null);
    setCompareMode("after");
    setSavedName(null);
    setErrorMsg(null);
  }, [opened, item?.id]);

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

  const toPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toPoint(e);
    if (!pt) return;
    drawingRef.current = true;
    setPreviewUrl(null);
    setErrorMsg(null);
    setStrokes(prev => [...prev, { points: [pt], radius: brushSize }]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = toPoint(e);
    if (!pt) return;
    setStrokes(prev => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      return [...prev.slice(0, -1), { points: [...last.points, pt], radius: last.radius }];
    });
  };

  const hasMask = strokes.length > 0 || regions.length > 0;

  const handleAutoDetect = async () => {
    if (!item || !grant) return;
    setErrorMsg(null);
    setPreviewUrl(null);
    setIsDetecting(true);
    try {
      const res = await endpoints.detectVaultItemWatermark(client, item.id, grant);
      setRegions(res.regions);
      if (res.regions.length === 0) setErrorMsg(t("watermark.noAutoDetected"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("watermark.detectFailed"));
    } finally {
      setIsDetecting(false);
    }
  };

  const runRemove = async (save: boolean) => {
    if (!item || !grant) return;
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
      const res = await endpoints.removeVaultItemWatermark(client, item.id, grant, {
        mask_png_base64: maskPng,
        regions,
        mode: "auto",
        save,
      });
      setPreviewUrl(res.preview_data_url);
      setCompareMode("after");
      if (save && res.saved && res.new_item) {
        setSavedName(res.new_item.name);
        void queryClient.invalidateQueries({ queryKey: vaultKeys.all });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("watermark.processFailed"));
    } finally {
      setIsProcessing(false);
      setIsSaving(false);
    }
  };

  if (!opened || !item) return null;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      centered
      title={
        <Group gap="xs">
          <IconEraser size={18} />
          <Text fw={600}>{t("vault.watermarkTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t("vault.watermarkHint")}
        </Text>

        <WatermarkToolbar
          isDetecting={isDetecting}
          hasMask={hasMask}
          brushSize={brushSize}
          onBrushSizeChange={setBrushSize}
          onAutoDetect={() => void handleAutoDetect()}
          onUndo={() => {
            setPreviewUrl(null);
            setStrokes(prev => prev.slice(0, -1));
          }}
          onClear={() => {
            setPreviewUrl(null);
            setStrokes([]);
            setRegions([]);
          }}
        />

        {previewUrl ? (
          <Group justify="center">
            <SegmentedControl
              size="xs"
              value={compareMode}
              onChange={v => setCompareMode(v === "before" ? "before" : "after")}
              data={[
                { value: "before", label: t("watermark.beforeOriginal") },
                { value: "after", label: t("watermark.afterPreview") },
              ]}
            />
          </Group>
        ) : null}

        <WatermarkCanvasStage
          previewUrl={previewUrl}
          compareMode={compareMode}
          mediaUrl={item.file_url}
          beforeAlt={item.name}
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

        {errorMsg ? (
          <Alert color="orange" variant="light">
            <Text size="xs">{errorMsg}</Text>
          </Alert>
        ) : null}

        {savedName ? (
          <Alert color="green" icon={<IconCheck size={16} />}>
            <Text size="xs">{t("vault.watermarkSaved", { name: savedName })}</Text>
          </Alert>
        ) : null}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("close")}
          </Button>
          <Button
            variant="light"
            loading={isProcessing}
            disabled={!hasMask || isSaving}
            onClick={() => void runRemove(false)}
          >
            {t("watermark.generatePreview")}
          </Button>
          <Button loading={isSaving} disabled={!hasMask || isProcessing} onClick={() => void runRemove(true)}>
            {t("vault.watermarkSave")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
