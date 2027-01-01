import { type WatermarkRegion } from "@librephotos/api-client";
import { Alert, Button, Group, Slider, Text } from "@mantine/core";
import { IconArrowBackUp, IconCheck, IconDownload, IconScan, IconSparkles, IconTrash } from "@tabler/icons-react";
import type React from "react";
import { useTranslation } from "react-i18next";

export type StrokePoint = { x: number; y: number };
export type Stroke = { points: StrokePoint[]; radius: number };

export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: Stroke[],
  regions: WatermarkRegion[]
) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "rgba(239, 68, 68, 0.42)";
  ctx.strokeStyle = "rgba(239, 68, 68, 0.9)";
  ctx.lineWidth = 2;
  for (const reg of regions) {
    ctx.fillRect(reg.x * width, reg.y * height, reg.w * width, reg.h * height);
    ctx.strokeRect(reg.x * width, reg.y * height, reg.w * width, reg.h * height);
  }
  ctx.strokeStyle = "rgba(239, 68, 68, 0.62)";
  ctx.fillStyle = "rgba(239, 68, 68, 0.62)";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) {
    const first = stroke.points[0];
    if (!first) continue;
    if (stroke.points.length === 1) {
      ctx.beginPath();
      ctx.arc(first.x * width, first.y * height, stroke.radius / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.lineWidth = stroke.radius;
    ctx.beginPath();
    ctx.moveTo(first.x * width, first.y * height);
    for (let i = 1; i < stroke.points.length; i += 1) {
      const pt = stroke.points[i];
      if (pt) ctx.lineTo(pt.x * width, pt.y * height);
    }
    ctx.stroke();
  }
}

export function WatermarkAlerts({
  lamaInstalled,
  hasComponent,
  errorMsg,
  savedFilename,
  savedHash,
  onOpenDownload,
  onPhotoSelect,
  onClose,
}: Readonly<{
  lamaInstalled: boolean;
  hasComponent: boolean;
  errorMsg: string | null;
  savedFilename: string | null;
  savedHash: string | null;
  onOpenDownload: () => void;
  onPhotoSelect?: (hash: string) => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <>
      {!lamaInstalled && (
        <Alert color="brand" variant="light" data-testid="watermark-model-banner" icon={<IconSparkles size={16} />}>
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="xs" flex="1 1 280px">
              {t("watermark.fastModeHint")}
            </Text>
            {hasComponent && (
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<IconDownload size={14} />}
                onClick={onOpenDownload}
                data-testid="watermark-download-model-btn"
              >
                {t("watermark.downloadLama")}
              </Button>
            )}
          </Group>
        </Alert>
      )}
      {errorMsg && (
        <Alert color="orange" variant="light" data-testid="watermark-error">
          <Text size="xs">{errorMsg}</Text>
        </Alert>
      )}
      {savedFilename && (
        <Alert color="green" icon={<IconCheck size={16} />} data-testid="watermark-saved-alert">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="xs">{t("watermark.savedCopyMessage", { filename: savedFilename })}</Text>
            {savedHash && onPhotoSelect && (
              <Button
                size="compact-xs"
                variant="light"
                color="green"
                onClick={() => {
                  onPhotoSelect(savedHash);
                  onClose();
                }}
              >
                {t("watermark.openCopy")}
              </Button>
            )}
          </Group>
        </Alert>
      )}
    </>
  );
}

export function WatermarkToolbar({
  isDetecting,
  hasMask,
  brushSize,
  onBrushSizeChange,
  onAutoDetect,
  onUndo,
  onClear,
}: Readonly<{
  isDetecting: boolean;
  hasMask: boolean;
  brushSize: number;
  onBrushSizeChange: (v: number) => void;
  onAutoDetect: () => void;
  onUndo: () => void;
  onClear: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <Group justify="space-between" wrap="wrap" gap="xs">
      <Group gap="xs" wrap="wrap">
        <Button
          size="xs"
          variant="light"
          leftSection={<IconScan size={15} />}
          loading={isDetecting}
          onClick={onAutoDetect}
          data-testid="watermark-detect-btn"
        >
          {t("watermark.autoDetect")}
        </Button>
        <Button
          size="xs"
          variant="subtle"
          leftSection={<IconArrowBackUp size={15} />}
          disabled={!hasMask}
          data-testid="watermark-undo-btn"
          onClick={onUndo}
        >
          {t("watermark.undo")}
        </Button>
        <Button
          size="xs"
          variant="subtle"
          color="gray"
          leftSection={<IconTrash size={15} />}
          disabled={!hasMask}
          data-testid="watermark-clear-btn"
          onClick={onClear}
        >
          {t("watermark.clear")}
        </Button>
      </Group>
      <Group gap="xs" align="center" wrap="nowrap" miw={180}>
        <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
          {t("watermark.brushSize")}
        </Text>
        <Slider
          value={brushSize}
          onChange={onBrushSizeChange}
          min={8}
          max={64}
          step={2}
          w={120}
          size="sm"
          aria-label={t("watermark.brushSize")}
        />
      </Group>
    </Group>
  );
}

type StageProps = Readonly<{
  previewUrl: string | null;
  compareMode: "before" | "after";
  mediaUrl: string;
  beforeAlt: string;
  afterAlt: string;
  canvasSize: { width: number; height: number };
  maxHeight: number;
  imgRef: React.RefObject<HTMLImageElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onImageLoad: () => void;
  onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerUp: () => void;
}>;

export function WatermarkCanvasStage({
  previewUrl,
  compareMode,
  mediaUrl,
  beforeAlt,
  afterAlt,
  canvasSize,
  maxHeight,
  imgRef,
  canvasRef,
  onImageLoad,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: StageProps) {
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        background: "#111216",
        borderRadius: 10,
        padding: 8,
        minHeight: 260,
        overflow: "hidden",
      }}
    >
      {previewUrl ? (
        <img
          src={compareMode === "after" ? previewUrl : mediaUrl}
          alt={compareMode === "after" ? afterAlt : beforeAlt}
          data-testid="watermark-preview-img"
          style={{ maxWidth: "100%", maxHeight, borderRadius: 6, display: "block" }}
        />
      ) : (
        <div style={{ position: "relative", width: canvasSize.width, height: canvasSize.height, maxWidth: "100%" }}>
          <img
            ref={imgRef}
            src={mediaUrl}
            alt={beforeAlt}
            onLoad={onImageLoad}
            draggable={false}
            style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", borderRadius: 6 }}
          />
          <canvas
            ref={canvasRef}
            width={canvasSize.width}
            height={canvasSize.height}
            data-testid="watermark-mask-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              cursor: "crosshair",
              touchAction: "none",
            }}
          />
        </div>
      )}
    </div>
  );
}
