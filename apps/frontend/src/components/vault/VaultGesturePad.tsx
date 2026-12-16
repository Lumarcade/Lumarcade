import { Text } from "@mantine/core";
import React, { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import classes from "./VaultGesturePad.module.css";

const PAD_SIZE = 234;
const CELL_SIZE = PAD_SIZE / 3;
const HIT_RADIUS = 26;
const MIN_POINTS = 4;

type Point = { x: number; y: number };

function dotCenter(index: number): Point {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: col * CELL_SIZE + CELL_SIZE / 2,
    y: row * CELL_SIZE + CELL_SIZE / 2,
  };
}

type Props = Readonly<{
  disabled?: boolean;
  hint?: string;
  onComplete: (pattern: number[]) => void;
  onTooShort?: () => void;
}>;

/** Interactive 3x3 gesture lock grid. Never logs or persists the raw pattern. */
export function VaultGesturePad({ disabled = false, hint, onComplete, onTooShort }: Props) {
  const { t } = useTranslation();
  const padRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [pointerPos, setPointerPos] = useState<Point | null>(null);
  const drawingRef = useRef(false);
  const selectedRef = useRef<number[]>([]);

  const hitTest = useCallback((clientX: number, clientY: number): { index: number; pos: Point } => {
    const pad = padRef.current;
    if (!pad) return { index: -1, pos: { x: 0, y: 0 } };
    const rect = pad.getBoundingClientRect();
    const width = rect.width || PAD_SIZE;
    const height = rect.height || PAD_SIZE;
    const sx = ((clientX - rect.left) * PAD_SIZE) / width;
    const sy = ((clientY - rect.top) * PAD_SIZE) / height;
    for (let i = 0; i < 9; i += 1) {
      const center = dotCenter(i);
      if (Math.hypot(sx - center.x, sy - center.y) <= HIT_RADIUS) {
        return { index: i, pos: { x: sx, y: sy } };
      }
    }
    return { index: -1, pos: { x: sx, y: sy } };
  }, []);

  const reset = useCallback(() => {
    drawingRef.current = false;
    selectedRef.current = [];
    setSelected([]);
    setPointerPos(null);
  }, []);

  const finish = useCallback(() => {
    if (!drawingRef.current) return;
    const pattern = selectedRef.current.slice();
    reset();
    if (pattern.length < MIN_POINTS) {
      onTooShort?.();
      return;
    }
    onComplete(pattern);
  }, [onComplete, onTooShort, reset]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    drawingRef.current = true;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore in synthetic test environments
    }
    const hit = hitTest(event.clientX, event.clientY);
    const initial = hit.index >= 0 ? [hit.index] : [];
    selectedRef.current = initial;
    setSelected(initial);
    setPointerPos(hit.pos);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drawingRef.current || disabled) return;
    const hit = hitTest(event.clientX, event.clientY);
    if (hit.index >= 0 && !selectedRef.current.includes(hit.index)) {
      const next = [...selectedRef.current, hit.index];
      selectedRef.current = next;
      setSelected(next);
    }
    setPointerPos(hit.pos);
  };

  const linePoints = selected.map(idx => {
    const c = dotCenter(idx);
    return `${c.x},${c.y}`;
  });
  if (drawingRef.current && pointerPos && selected.length > 0) {
    linePoints.push(`${pointerPos.x},${pointerPos.y}`);
  }

  return (
    <div className={classes.wrapper}>
      <Text size="xs" c="dimmed" ta="center">
        {hint ?? t("vault.gestureHint")}
      </Text>
      <div
        ref={padRef}
        data-testid="vault-gesture-pad"
        role="group"
        aria-label={t("vault.gesturePadLabel")}
        className={disabled ? `${classes.pad} ${classes.padDisabled}` : classes.pad}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finish}
        onPointerCancel={reset}
      >
        <svg className={classes.svg} viewBox={`0 0 ${PAD_SIZE} ${PAD_SIZE}`} aria-hidden>
          <polyline className={classes.line} points={linePoints.join(" ")} />
        </svg>
        <div className={classes.grid}>
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map(index => {
            const active = selected.includes(index);
            return (
              <div key={index} className={classes.cell}>
                <div
                  data-testid={`vault-gesture-dot-${index}`}
                  data-active={active ? "true" : "false"}
                  className={active ? `${classes.dot} ${classes.dotActive}` : classes.dot}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
