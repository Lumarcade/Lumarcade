import React, { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useReelsPlayerSync } from "./useReelsPlayerSync";

type HarnessProps = {
  src: string;
  initialTime?: number;
  playbackRate?: number;
  onTimeChange?: (currentTime: number, duration: number, ended: boolean) => void;
};

let latestSync: ReturnType<typeof useReelsPlayerSync> | null = null;
let latestVideo: HTMLVideoElement | null = null;

function Harness({ src, initialTime = 0, playbackRate = 1, onTimeChange }: HarnessProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sync = useReelsPlayerSync({
    videoRef,
    src,
    hasFaceStart: false,
    playbackRate,
    initialTime,
    onTimeChange,
  });
  latestSync = sync;
  return (
    <video
      ref={el => {
        videoRef.current = el;
        latestVideo = el;
      }}
      src={src}
    />
  );
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container?.remove();
  latestSync = null;
  latestVideo = null;
});

describe("useReelsPlayerSync", () => {
  it("does not overwrite saved initialTime on rapid switch before metadata loads, and pauses on unmount", async () => {
    const onTimeChange = vi.fn<(t: number, d: number, e: boolean) => void>();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(<Harness src="/v1.mp4" initialTime={18.5} playbackRate={1.5} onTimeChange={onTimeChange} />);
    });

    const video = latestVideo!;
    const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {});
    Object.defineProperty(video, "paused", { value: false, configurable: true });
    Object.defineProperty(video, "readyState", { value: 0, configurable: true });
    Object.defineProperty(video, "currentTime", { value: 0, writable: true, configurable: true });
    Object.defineProperty(video, "duration", { value: 60, configurable: true });

    // Early timeupdate before metadata/restore should be ignored
    await act(async () => {
      latestSync?.onTimeUpdate();
    });
    expect(onTimeChange).not.toHaveBeenCalled();

    // Unmounting before restore must pause and must not report 0 over saved 18.5
    await act(async () => {
      root?.unmount();
      root = undefined;
    });
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(onTimeChange).not.toHaveBeenCalled();
  });

  it("restores initialTime once metadata is ready and reports subsequent progress", async () => {
    const onTimeChange = vi.fn<(t: number, d: number, e: boolean) => void>();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(<Harness src="/v1.mp4" initialTime={18.5} playbackRate={1.5} onTimeChange={onTimeChange} />);
    });

    const video = latestVideo!;
    Object.defineProperty(video, "readyState", { value: 1, configurable: true });
    Object.defineProperty(video, "currentTime", { value: 0, writable: true, configurable: true });
    Object.defineProperty(video, "duration", { value: 60, configurable: true });

    await act(async () => {
      latestSync?.restoreInitialTime();
    });
    expect(video.currentTime).toBe(18.5);

    video.currentTime = 24.0;
    await act(async () => {
      latestSync?.onTimeUpdate();
    });
    expect(onTimeChange).toHaveBeenCalledWith(24.0, 60, false);
  });
});
