import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoAdvanceCountdown } from "./useAutoAdvanceCountdown";

let latest: ReturnType<typeof useAutoAdvanceCountdown>;
let root: Root | undefined;
let container: HTMLDivElement;

function Harness({ onComplete, seconds }: { onComplete: () => void; seconds?: number }) {
  latest = useAutoAdvanceCountdown(onComplete, seconds);
  return null;
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
  }
  container?.remove();
  vi.useRealTimers();
});

async function mount(onComplete: () => void, seconds?: number) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness onComplete={onComplete} seconds={seconds} />);
  });
}

describe("useAutoAdvanceCountdown", () => {
  it("counts down from 3 to 0 and invokes onComplete once", async () => {
    const onComplete = vi.fn<() => void>();
    await mount(onComplete);
    expect(latest.remaining).toBeNull();

    await act(async () => {
      latest.start();
    });
    expect(latest.remaining).toBe(3);

    for (const expected of [2, 1]) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(latest.remaining).toBe(expected);
      expect(onComplete).not.toHaveBeenCalled();
    }

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(latest.remaining).toBeNull();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("stops counting and does not call onComplete when cancelled", async () => {
    const onComplete = vi.fn<() => void>();
    await mount(onComplete);

    await act(async () => {
      latest.start();
      vi.advanceTimersByTime(1000);
    });
    expect(latest.remaining).toBe(2);

    await act(async () => {
      latest.cancel();
      vi.advanceTimersByTime(3000);
    });
    expect(latest.remaining).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("resets cleanly back to 3 if start is called again mid-countdown", async () => {
    const onComplete = vi.fn<() => void>();
    await mount(onComplete);

    await act(async () => {
      latest.start();
      vi.advanceTimersByTime(2000);
    });
    expect(latest.remaining).toBe(1);

    await act(async () => {
      latest.start();
    });
    expect(latest.remaining).toBe(3);

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(latest.remaining).toBe(1);
    expect(onComplete).not.toHaveBeenCalled();
  });
});
