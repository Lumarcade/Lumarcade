import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Text, View } from "react-native";
import Svg, { Polyline } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/theme";

export const GESTURE_PAD_SIZE = 234;
export const GESTURE_MIN_POINTS = 4;
const CELL_SIZE = GESTURE_PAD_SIZE / 3;
const HIT_RADIUS = 26;

type Point = { x: number; y: number };

export function gestureDotCenter(index: number): Point {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: col * CELL_SIZE + CELL_SIZE / 2,
    y: row * CELL_SIZE + CELL_SIZE / 2,
  };
}

export function hitTestGesturePad(x: number, y: number, padSize = GESTURE_PAD_SIZE): number {
  const scale = padSize > 0 ? GESTURE_PAD_SIZE / padSize : 1;
  const sx = x * scale;
  const sy = y * scale;
  for (let i = 0; i < 9; i += 1) {
    const center = gestureDotCenter(i);
    if (Math.hypot(sx - center.x, sy - center.y) <= HIT_RADIUS) {
      return i;
    }
  }
  return -1;
}

type Props = {
  disabled?: boolean;
  hint?: string;
  onComplete: (pattern: number[]) => void;
  onTooShort?: () => void;
  testID?: string;
};

/**
 * Interactive 3x3 gesture lock pad. Never persists or logs the drawn pattern.
 */
export function VaultGesturePad({ disabled = false, hint, onComplete, onTooShort, testID = "vault-gesture-pad" }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [selected, setSelected] = useState<number[]>([]);
  const [pointerPos, setPointerPos] = useState<Point | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const drawingRef = useRef(false);
  const selectedRef = useRef<number[]>([]);
  const startPosRef = useRef<Point | null>(null);
  const callbacksRef = useRef({ disabled, onComplete, onTooShort });

  useEffect(() => {
    callbacksRef.current = { disabled, onComplete, onTooShort };
  }, [disabled, onComplete, onTooShort]);

  const reset = useCallback(() => {
    drawingRef.current = false;
    selectedRef.current = [];
    startPosRef.current = null;
    setIsDrawing(false);
    setSelected([]);
    setPointerPos(null);
  }, []);

  useEffect(() => reset, [reset]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !callbacksRef.current.disabled,
        onMoveShouldSetPanResponder: () => !callbacksRef.current.disabled,
        onPanResponderGrant: (evt) => {
          if (callbacksRef.current.disabled) return;
          const pos = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          drawingRef.current = true;
          startPosRef.current = pos;
          const hit = hitTestGesturePad(pos.x, pos.y);
          const initial = hit >= 0 ? [hit] : [];
          selectedRef.current = initial;
          setIsDrawing(true);
          setSelected(initial);
          setPointerPos(pos);
        },
        onPanResponderMove: (evt, gestureState) => {
          if (!drawingRef.current || callbacksRef.current.disabled) return;
          const start = startPosRef.current;
          const pos =
            start && (gestureState.dx !== 0 || gestureState.dy !== 0)
              ? { x: start.x + gestureState.dx, y: start.y + gestureState.dy }
              : { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          const hit = hitTestGesturePad(pos.x, pos.y);
          if (hit >= 0 && !selectedRef.current.includes(hit)) {
            const next = [...selectedRef.current, hit];
            selectedRef.current = next;
            setSelected(next);
          }
          setPointerPos(pos);
        },
        onPanResponderRelease: () => {
          if (!drawingRef.current) return;
          const pattern = selectedRef.current.slice();
          reset();
          if (pattern.length < GESTURE_MIN_POINTS) {
            callbacksRef.current.onTooShort?.();
            return;
          }
          callbacksRef.current.onComplete(pattern);
        },
        onPanResponderTerminate: () => {
          reset();
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [reset]
  );

  const linePoints = selected.map((idx) => {
    const center = gestureDotCenter(idx);
    return `${center.x},${center.y}`;
  });
  if (isDrawing && pointerPos && selected.length > 0) {
    linePoints.push(`${pointerPos.x},${pointerPos.y}`);
  }

  return (
    <View style={{ alignItems: "center", gap: 10 }}>
      <Text style={{ color: theme.muted, fontSize: 13, textAlign: "center" }}>
        {hint ?? t("vault.gestureHint")}
      </Text>
      <View
        testID={testID}
        accessibilityLabel={t("vault.gesturePadLabel")}
        style={{
          width: GESTURE_PAD_SIZE,
          height: GESTURE_PAD_SIZE,
          opacity: disabled ? 0.5 : 1,
          position: "relative",
        }}
        {...panResponder.panHandlers}
      >
        <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
          <Svg width={GESTURE_PAD_SIZE} height={GESTURE_PAD_SIZE}>
            <Polyline
              points={linePoints.join(" ")}
              fill="none"
              stroke={theme.brand}
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={0.85}
            />
          </Svg>
        </View>
        <View
          pointerEvents="none"
          style={{
            width: GESTURE_PAD_SIZE,
            height: GESTURE_PAD_SIZE,
            flexDirection: "row",
            flexWrap: "wrap",
          }}
        >
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((index) => {
            const active = selected.includes(index);
            return (
              <View
                key={index}
                style={{
                  width: CELL_SIZE,
                  height: CELL_SIZE,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <View
                  testID={`vault-gesture-dot-${index}`}
                  accessibilityState={{ selected: active }}
                  style={{
                    width: active ? 22 : 18,
                    height: active ? 22 : 18,
                    borderRadius: 11,
                    borderWidth: 2,
                    borderColor: active ? theme.brand : theme.border,
                    backgroundColor: active ? theme.brand : theme.card,
                  }}
                />
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
