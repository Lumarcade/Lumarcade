import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_WIDTH_DELTA, useGridResize } from "./useGridResize";

type ObserverCallback = () => void;

let observerCallback: ObserverCallback | null = null;
let pendingFrames: FrameRequestCallback[] = [];
const disconnectSpy = vi.fn<() => void>();

function flushFrames() {
  const frames = pendingFrames;
  pendingFrames = [];
  for (const cb of frames) cb(0);
}

class MockResizeObserver {
  constructor(cb: ObserverCallback) {
    observerCallback = cb;
  }

  observe() {}

  unobserve() {}

  disconnect() {
    disconnectSpy();
  }
}

let container: HTMLDivElement;
let root: Root;

function Probe({ widthRef, onResize }: { widthRef: { current: number }; onResize: () => void }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (node) {
        Object.defineProperty(node, "offsetWidth", {
          configurable: true,
          get: () => widthRef.current,
        });
      }
      ref.current = node;
    },
    [widthRef]
  );
  useGridResize(ref, onResize);
  return <div ref={setRef} data-testid="grid" />;
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

beforeEach(() => {
  observerCallback = null;
  pendingFrames = [];
  disconnectSpy.mockClear();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => {
    pendingFrames.push(cb);
    return pendingFrames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    pendingFrames = [];
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("useGridResize micro-jitter guard", () => {
  it("ignores <= 1px width jitter and zero width, but triggers on >= MIN_WIDTH_DELTA", async () => {
    const widthRef = { current: 1000 };
    const onResize = vi.fn<() => void>();

    await act(async () => {
      root.render(<Probe widthRef={widthRef} onResize={onResize} />);
    });

    // Re-trigger with 0px (hidden element) -> ignored
    widthRef.current = 0;
    observerCallback?.();
    flushFrames();
    expect(onResize).not.toHaveBeenCalled();

    // 1px jitter -> ignored
    widthRef.current = 1000 + (MIN_WIDTH_DELTA - 1);
    observerCallback?.();
    flushFrames();
    expect(onResize).not.toHaveBeenCalled();

    widthRef.current = 1000 - (MIN_WIDTH_DELTA - 1);
    observerCallback?.();
    flushFrames();
    expect(onResize).not.toHaveBeenCalled();

    // Real width change -> triggers
    widthRef.current = 1000 - MIN_WIDTH_DELTA;
    observerCallback?.();
    flushFrames();
    expect(onResize).toHaveBeenCalledTimes(1);

    // Subsequent 1px jitter around new laidOutWidth -> ignored
    widthRef.current = 1000 - MIN_WIDTH_DELTA + 1;
    observerCallback?.();
    flushFrames();
    expect(onResize).toHaveBeenCalledTimes(1);
  });
});
