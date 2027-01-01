import type { VaultItem } from "@librephotos/api-client";
import { useEffect, useState } from "react";
import type { VaultToolKind } from "./VaultToolbar";

export function useVaultOverlayState(shielded: boolean) {
  const [activeTool, setActiveTool] = useState<VaultToolKind | null>(null);
  const [watermarkItem, setWatermarkItem] = useState<VaultItem | null>(null);
  const [restoreItem, setRestoreItem] = useState<VaultItem | null>(null);
  const [pulledItem, setPulledItem] = useState<VaultItem | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [playing, setPlaying] = useState(false);

  const clear = () => {
    setPulledItem(null);
    setViewerIndex(null);
    setPreviewId(null);
    setActiveTool(null);
    setWatermarkItem(null);
    setRestoreItem(null);
    setPlaying(false);
    setSelectedIds(new Set());
  };

  useEffect(() => {
    if (shielded) clear();
  }, [shielded]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") clear();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (previewId === null) return;
    const stop = () => setPreviewId(null);
    window.addEventListener("scroll", stop, { passive: true });
    return () => window.removeEventListener("scroll", stop);
  }, [previewId]);

  const selectionMode = selectedIds.size > 0;
  useEffect(() => {
    if (!selectionMode || viewerIndex !== null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedIds(new Set());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectionMode, viewerIndex]);

  return {
    activeTool,
    setActiveTool,
    watermarkItem,
    setWatermarkItem,
    restoreItem,
    setRestoreItem,
    pulledItem,
    setPulledItem,
    viewerIndex,
    setViewerIndex,
    previewId,
    setPreviewId,
    selectedIds,
    setSelectedIds,
    playing,
    setPlaying,
    selectionMode,
    clear,
  };
}
