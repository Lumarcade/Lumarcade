import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export const MIN_TITLE_WIDTH = 240;
export const COMPACT_HYSTERESIS = 20;
export const EXIT_COMPACT_TITLE_WIDTH = MIN_TITLE_WIDTH + COMPACT_HYSTERESIS;

type Widths = Readonly<{
  header: number;
  text: number;
  actions: number;
  labelledActions: number;
  isCompact?: boolean;
}>;

export function titleTooNarrow({ header, text, actions, labelledActions, isCompact = false }: Widths): boolean {
  if (header === 0) return false;
  const threshold = isCompact ? EXIT_COMPACT_TITLE_WIDTH : MIN_TITLE_WIDTH;
  return text + actions - labelledActions < threshold;
}

type Parts = Readonly<{
  root: RefObject<HTMLDivElement | null>;
  text: RefObject<HTMLDivElement | null>;
  actions: RefObject<HTMLDivElement | null>;
}>;

export function usePageHeaderCompact({ root, text, actions }: Parts, hasActions: boolean): boolean {
  const [compact, setCompact] = useState(false);
  const compactNow = useRef(false);
  const labelledWidth = useRef(0);

  useLayoutEffect(() => {
    const rootEl = root.current;
    const textEl = text.current;
    const actionsEl = actions.current;
    if (!hasActions || !rootEl || !textEl || !actionsEl) return undefined;
    const measure = () => {
      if (!compactNow.current) labelledWidth.current = actionsEl.offsetWidth;
      const next = titleTooNarrow({
        header: rootEl.clientWidth,
        text: textEl.offsetWidth,
        actions: actionsEl.offsetWidth,
        labelledActions: labelledWidth.current,
        isCompact: compactNow.current,
      });
      if (next !== compactNow.current) {
        compactNow.current = next;
        setCompact(next);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(rootEl);
    observer.observe(actionsEl);
    return () => observer.disconnect();
  }, [root, text, actions, hasActions]);

  return compact;
}
