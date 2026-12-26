import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { ReelsFeed } from "./ReelsFeed";
import { clearReelsSession } from "./reelsSession";
import type { ReelsBatchFetcher, ReelsPhoto } from "./useReelsQueue";

const playerStubs = vi.hoisted(() => ({
  onEndedById: new Map<string, (() => void) | undefined>(),
  onMutedChangeById: new Map<string, ((muted: boolean) => void) | undefined>(),
  onTimeChangeById: new Map<string, ((time: number, duration: number, ended: boolean) => void) | undefined>(),
  setFavorite: vi.fn<(req: { image_hashes: string[]; favorite: boolean }) => void>(),
  markDeleted: vi.fn<(req: { image_hashes: string[]; deleted: boolean }) => void>(),
}));

vi.mock("../../api_client/photos/hooks", () => ({
  useSetFavoritePhotosMutation: () => ({ mutate: playerStubs.setFavorite }),
  useMarkPhotosDeletedMutation: () => ({ mutate: playerStubs.markDeleted }),
}));

vi.mock("../lightbox/Sidebar", () => ({
  Sidebar: ({ id }: { id: string }) => <div data-testid="reels-info-sidebar" data-id={id} />,
}));

vi.mock("../modals/AlbumEdit/AlbumEditModal", () => ({
  AlbumEditModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="reels-album-modal" /> : null),
}));

vi.mock("../movephotos/MovePhotosModal", () => ({
  MovePhotosModal: ({ opened }: { opened: boolean }) => (opened ? <div data-testid="reels-move-modal" /> : null),
}));

vi.mock("../../api_client/user/hooks/useCurrentUserSelfDetailsQuery", () => ({
  useCurrentUserSelfDetailsQuery: () => ({ data: { favorite_min_rating: 4 } }),
}));

vi.mock("../lightbox/VideoPlayer", () => ({
  VideoPlayer: ({
    mediaHash,
    playing,
    url,
    fallbackUrl,
    controls,
    muted,
    playbackRate,
    initialTime,
    onMutedChange,
    onTimeChange,
    onEnded,
  }: {
    mediaHash?: string;
    playing?: boolean;
    url: string;
    fallbackUrl?: string;
    controls?: boolean;
    muted?: boolean;
    playbackRate?: number;
    initialTime?: number;
    onMutedChange?: (muted: boolean) => void;
    onTimeChange?: (time: number, duration: number, ended: boolean) => void;
    onEnded?: () => void;
  }) => {
    const photoId = mediaHash?.replace(/^hash-/, "");
    if (photoId) {
      playerStubs.onEndedById.set(photoId, onEnded);
      playerStubs.onMutedChangeById.set(photoId, onMutedChange);
      playerStubs.onTimeChangeById.set(photoId, onTimeChange);
    }
    return (
      <div
        data-testid="reels-video-player"
        data-playing={String(playing)}
        data-photo-id={photoId}
        data-url={url}
        data-fallback-url={fallbackUrl ?? ""}
        data-controls={String(controls ?? true)}
        data-muted={String(muted ?? false)}
        data-playback-rate={String(playbackRate ?? 1)}
        data-initial-time={String(initialTime ?? 0)}
      />
    );
  },
}));

function makeVideo(id: string): ReelsPhoto {
  return {
    id,
    image_hash: `hash-${id}`,
  };
}

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  Element.prototype.scrollIntoView = vi.fn<() => void>();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  clearReelsSession();
  localStorage.clear();
  playerStubs.onEndedById.clear();
  playerStubs.onMutedChangeById.clear();
  playerStubs.onTimeChangeById.clear();
  playerStubs.setFavorite.mockReset();
  class StubIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
  }
  container?.remove();
  clearReelsSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderFeed(fetcher: ReelsBatchFetcher, onBack = vi.fn<() => void>()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <MantineProvider env="test">
        <ReelsFeed fetcher={fetcher} onBack={onBack} />
      </MantineProvider>
    );
  });
  return { onBack };
}

describe("ReelsFeed", () => {
  it("retries a failed prefetch twice, then continues from the tail on tap", async () => {
    const fetcher = vi
      .fn<ReelsBatchFetcher>()
      .mockResolvedValueOnce([makeVideo("a")])
      .mockRejectedValue(new Error("offline"));
    await renderFeed(fetcher);
    await act(async () => {
      playerStubs.onEndedById.get("a")?.();
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    const retry = Array.from(container.querySelectorAll("button")).find(
      button => button.textContent === i18n.t("reels.continue")
    );
    expect(retry).toBeDefined();
    fetcher.mockResolvedValueOnce(["b", "c", "d", "e"].map(makeVideo));
    await act(async () => retry?.click());
    expect(container.querySelector("[data-photo-id]")?.getAttribute("data-photo-id")).toBe("b");
    expect(container.textContent).not.toContain(i18n.t("reels.continue"));
  });

  it("keeps the active player, restores discarded progress and freezes the countdown while away", async () => {
    await renderFeed(async () => ["a", "b", "c", "d"].map(makeVideo));
    const player = container.querySelector("[data-photo-id]");
    const video = document.createElement("video");
    player?.appendChild(video);
    const pause = vi.spyOn(video, "pause").mockImplementation(() => {});
    Object.defineProperty(video, "readyState", { value: 1 });
    Object.defineProperty(video, "paused", { value: false });
    video.currentTime = 12.5;
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
      expect(pause).toHaveBeenCalled();
    });
    expect(player?.getAttribute("data-playing")).toBe("false");
    video.currentTime = 0;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(video.currentTime).toBe(12.5);
    expect(player?.getAttribute("data-playing")).toBe("true");
    await act(async () => {
      playerStubs.onEndedById.get("a")?.();
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    await act(async () => {
      vi.advanceTimersByTime(60000);
    });
    expect(container.querySelector("[data-photo-id]")).toBe(player);
    await act(async () => {
      window.dispatchEvent(new Event("pageshow"));
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.querySelector("[data-photo-id]")?.getAttribute("data-photo-id")).toBe("b");
  });

  it("keeps at most 16 entries on Android without offscreen video preloaders", async () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android vivo EdgA");
    try {
      let serial = 0;
      await renderFeed(async () => Array.from({ length: 8 }, () => makeVideo(String(serial++))));
      for (let step = 1; step <= 38; step++) {
        await act(async () => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
        });
        expect(container.querySelectorAll("[data-reel-index]").length).toBeLessThanOrEqual(16);
        expect(container.querySelectorAll('[data-testid="reels-poster"]').length).toBeLessThanOrEqual(2);
        expect(container.querySelector('[data-testid="reels-preload"]')).toBeNull();
        expect(container.querySelector("[data-photo-id]")?.getAttribute("data-photo-id")).toBe(String(step));
      }
    } finally {
      ua.mockRestore();
    }
  });

  it("keeps the active video and bounds the queue over 500 transitions", async () => {
    let serial = 0;
    await renderFeed(async () => Array.from({ length: 8 }, () => makeVideo(String(serial++))));
    for (let step = 1; step <= 500; step++) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      });
      expect(container.querySelectorAll("[data-reel-index]").length).toBeLessThanOrEqual(100);
      expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe(
        String(step)
      );
    }
  }, 60000);

  it("mounts VideoPlayer muted by default, preloads next metadata, and unmounts distant slides", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    const players = container.querySelectorAll('[data-testid="reels-video-player"]');
    expect(players).toHaveLength(1);
    expect(players[0]?.getAttribute("data-photo-id")).toBe("v1");
    expect(players[0]?.getAttribute("data-muted")).toBe("true");
    expect(players[0]?.getAttribute("data-fallback-url")).toContain("transcode=1");

    const posters = container.querySelectorAll('[data-testid="reels-poster"]');
    expect(posters).toHaveLength(1);
    expect(posters[0]?.getAttribute("src")).toContain("hash-v2");

    const preloads = container.querySelectorAll('[data-testid="reels-preload"]');
    expect(preloads).toHaveLength(1);
    expect(preloads[0]?.getAttribute("preload")).toBe("metadata");
  });

  it("remembers unmute state across slides and restores the 5-minute session on re-entry", async () => {
    const videos = ["v1", "v2", "v3", "v4", "v5"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    await act(async () => {
      playerStubs.onMutedChangeById.get("v1")?.(false);
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-muted")).toBe("false");

    // Leave and come back 2 minutes later: restores v2 and unmuted state without refetching.
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
    container.remove();

    vi.advanceTimersByTime(2 * 60 * 1000);
    const fetcher2 = vi.fn<ReelsBatchFetcher>().mockResolvedValue([makeVideo("fresh")]);
    await renderFeed(fetcher2);

    expect(fetcher2).not.toHaveBeenCalled();
    const restoredPlayer = container.querySelector('[data-testid="reels-video-player"]');
    expect(restoredPlayer?.getAttribute("data-photo-id")).toBe("v2");
    expect(restoredPlayer?.getAttribute("data-muted")).toBe("false");
  });

  it("steps exactly one slide per desktop wheel cooldown", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);
    const scroller = container.querySelector('[data-testid="reels-scroller"]');
    expect(scroller).not.toBeNull();

    await act(async () => {
      scroller?.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
      scroller?.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");

    await act(async () => {
      vi.advanceTimersByTime(400);
      scroller?.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v3");
  });

  it("auto-fades the top bar after 3 seconds of idle and reveals it on pointer movement", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);
    const topBar = container.querySelector('[data-testid="reels-topbar"]');
    expect(topBar?.getAttribute("data-visible")).toBe("true");

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(topBar?.getAttribute("data-visible")).toBe("false");

    await act(async () => {
      container
        .querySelector('[data-testid="reels-root"]')
        ?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    expect(topBar?.getAttribute("data-visible")).toBe("true");
  });

  it("shows a 3-second countdown on video end and auto-advances when it reaches 0", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
    });

    expect(container.textContent).toContain("Next video in 3s");

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });

    expect(container.textContent).not.toContain("Next video in");
    const activePlayer = container.querySelector('[data-testid="reels-video-player"]');
    expect(activePlayer?.getAttribute("data-photo-id")).toBe("v2");
  });

  it("cancels the countdown when clicking Cancel and advances immediately when clicking Next now", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
    });
    const cancelBtn = Array.from(container.querySelectorAll("button")).find(btn => btn.textContent === "Cancel");
    expect(cancelBtn).toBeDefined();

    await act(async () => {
      cancelBtn?.click();
      vi.advanceTimersByTime(5000);
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v1");

    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
    });
    const nextNowBtn = Array.from(container.querySelectorAll("button")).find(btn => btn.textContent === "Next now");
    expect(nextNowBtn).toBeDefined();

    await act(async () => {
      nextNowBtn?.click();
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");
  });

  it("resets to index 0 and cancels countdown when switching orientation", async () => {
    const allVideos = ["a1", "a2", "a3", "a4"].map(makeVideo);
    const portraitVideos = ["p1", "p2", "p3", "p4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValueOnce(allVideos).mockResolvedValueOnce(portraitVideos);

    await renderFeed(fetcher);

    await act(async () => {
      playerStubs.onEndedById.get("a1")?.();
    });
    expect(container.textContent).toContain("Next video in 3s");

    const portraitBtn = Array.from(container.querySelectorAll("button")).find(btn => btn.textContent === "Portrait");
    expect(portraitBtn).toBeDefined();

    await act(async () => {
      portraitBtn?.click();
    });

    expect(container.textContent).not.toContain("Next video in");
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("p1");
  });

  it("supports ArrowDown, ArrowUp, and Escape keyboard navigation", async () => {
    const videos = ["v1", "v2", "v3", "v4"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);
    const { onBack } = await renderFeed(fetcher);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v1");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("advances once the next batch arrives if countdown completes while waiting at the end", async () => {
    let resolveNext!: (items: ReelsPhoto[]) => void;
    const nextBatchPromise = new Promise<ReelsPhoto[]>(resolve => {
      resolveNext = resolve;
    });
    const fetcher = vi
      .fn<ReelsBatchFetcher>()
      .mockResolvedValueOnce([makeVideo("v1")])
      .mockReturnValueOnce(nextBatchPromise);

    await renderFeed(fetcher);

    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
      vi.advanceTimersByTime(5000);
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v1");

    await act(async () => {
      resolveNext([makeVideo("v2"), makeVideo("v3"), makeVideo("v4")]);
      await nextBatchPromise;
    });

    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");
  });

  it("toggles favorite via useSetFavoritePhotosMutation and persists rating in session", async () => {
    const videos = ["v1", "v2"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    const favBtn = container.querySelector<HTMLButtonElement>('[data-testid="reels-favorite-btn"]');
    expect(favBtn?.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      favBtn?.click();
    });
    expect(playerStubs.setFavorite).toHaveBeenCalledWith(
      { image_hashes: ["hash-v1"], favorite: true },
      expect.any(Object)
    );
    expect(favBtn?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      favBtn?.click();
    });
    expect(playerStubs.setFavorite).toHaveBeenLastCalledWith(
      { image_hashes: ["hash-v1"], favorite: false },
      expect.any(Object)
    );
    expect(favBtn?.getAttribute("aria-pressed")).toBe("false");
  });

  it("persists playbackRate across slides and mounts", async () => {
    const videos = ["v1", "v2", "v3"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);
    const speedBtn = container.querySelector<HTMLButtonElement>('[data-testid="reels-speed-btn"]');
    await act(async () => {
      speedBtn?.click();
    });
    const rate2x = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el =>
      el.textContent?.includes("2×")
    );
    await act(async () => {
      rate2x?.click();
    });

    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-playback-rate")).toBe("2");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-playback-rate")).toBe("2");
  });

  it("remembers unfinished progress when swiping back, and resets to 0 after video ends", async () => {
    const videos = ["v1", "v2", "v3"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);
    await act(async () => {
      playerStubs.onTimeChangeById.get("v1")?.(12.5, 60, false);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    });
    const restoredV1 = container.querySelector('[data-testid="reels-video-player"]');
    expect(restoredV1?.getAttribute("data-photo-id")).toBe("v1");
    expect(restoredV1?.getAttribute("data-initial-time")).toBe("12.5");

    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-initial-time")).toBe("0");
  });

  it("opens info drawer and moves to trash with advance to next video (#15)", async () => {
    const videos = ["v1", "v2", "v3"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);

    await renderFeed(fetcher);

    const infoBtn = container.querySelector<HTMLButtonElement>('[data-testid="reels-info-btn"]');
    expect(infoBtn).not.toBeNull();
    await act(async () => {
      infoBtn?.click();
    });
    expect(document.querySelector('[data-testid="reels-info-sidebar"]')?.getAttribute("data-id")).toBe("hash-v1");

    const trashBtn = container.querySelector<HTMLButtonElement>('[data-testid="reels-trash-btn"]');
    expect(trashBtn).not.toBeNull();
    await act(async () => {
      trashBtn?.click();
    });
    expect(playerStubs.markDeleted).toHaveBeenCalledWith({ image_hashes: ["hash-v1"], deleted: true });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");
  });

  it("supports vertical touch swipe when viewport is zoomed or child video is fullscreened", async () => {
    const videos = ["v1", "v2", "v3"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);
    const originalProtoReq = HTMLElement.prototype.requestFullscreen;
    const requestFs = vi.fn<() => Promise<void>>().mockResolvedValue();
    HTMLElement.prototype.requestFullscreen = requestFs;
    try {
      await renderFeed(fetcher);

      const rootEl = container.querySelector<HTMLDivElement>('[data-testid="reels-root"]');
      expect(rootEl).not.toBeNull();
      if (!rootEl) return;

      const fsBtn = container.querySelector<HTMLButtonElement>('[data-testid="reels-fullscreen-btn"]');
      expect(fsBtn).not.toBeNull();
      if (!fsBtn) return;
      await act(async () => {
        fsBtn.click();
      });
      expect(requestFs).toHaveBeenCalledTimes(1);

      vi.stubGlobal("visualViewport", { scale: 1.5 });
      const dispatchTouch = (type: string, x: number, y: number) => {
        const event = new Event(type, { bubbles: true });
        Object.defineProperty(event, "touches", { value: type === "touchstart" ? [{ clientX: x, clientY: y }] : [] });
        Object.defineProperty(event, "changedTouches", { value: [{ clientX: x, clientY: y }] });
        rootEl.dispatchEvent(event);
      };

      await act(async () => {
        dispatchTouch("touchstart", 200, 400);
        dispatchTouch("touchend", 200, 260);
      });
      expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v2");

      vi.stubGlobal("visualViewport", { scale: 1 });
      const activeVideo = container.querySelector('[data-testid="reels-video-player"]');
      expect(activeVideo).not.toBeNull();
      if (!activeVideo) return;
      Object.defineProperty(document, "fullscreenElement", { value: activeVideo, configurable: true });
      try {
        await act(async () => {
          dispatchTouch("touchstart", 200, 220);
          dispatchTouch("touchend", 200, 380);
        });
        expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v1");
        expect(requestFs).toHaveBeenCalledTimes(2);
      } finally {
        Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
      }
    } finally {
      HTMLElement.prototype.requestFullscreen = originalProtoReq;
    }
  });

  it("disables next-video metadata preload and hides container fullscreen button on iPhone Safari", async () => {
    const videos = ["v1", "v2", "v3"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);
    const uaSpy = vi
      .spyOn(window.navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148");
    try {
      await renderFeed(fetcher);
      expect(container.querySelectorAll('[data-testid="reels-video-player"]')).toHaveLength(1);
      expect(container.querySelectorAll('[data-testid="reels-poster"]')).toHaveLength(1);
      expect(container.querySelectorAll('[data-testid="reels-preload"]')).toHaveLength(0);
      expect(container.querySelector('[data-testid="reels-fullscreen-btn"]')).toBeNull();
    } finally {
      uaSpy.mockRestore();
    }
  });

  it("hides native video controls during the ended countdown and restores them on Cancel", async () => {
    const videos = ["v1", "v2"].map(makeVideo);
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValue(videos);
    await renderFeed(fetcher);

    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-controls")).toBe("true");
    await act(async () => {
      playerStubs.onEndedById.get("v1")?.();
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-controls")).toBe("false");

    const cancelBtn = Array.from(container.querySelectorAll("button")).find(btn => btn.textContent === "Cancel");
    expect(cancelBtn).not.toBeUndefined();
    await act(async () => {
      cancelBtn?.click();
    });
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-controls")).toBe("true");
  });

  it("evicts distant slides with a sliding window and releases preload video buffers on switch", async () => {
    const videos = Array.from({ length: 40 }, (_, i) => makeVideo(`v${i + 1}`));
    const fetcher = vi.fn<ReelsBatchFetcher>().mockResolvedValueOnce(videos).mockResolvedValue([]);
    await renderFeed(fetcher);

    expect(container.querySelectorAll("[data-reel-index]")).toHaveLength(40);
    const firstPreload = container.querySelector('[data-testid="reels-preload"]') as HTMLVideoElement | null;
    expect(firstPreload).not.toBeNull();
    const preloadPause = firstPreload ? vi.spyOn(firstPreload, "pause").mockImplementation(() => {}) : null;
    const preloadLoad = firstPreload ? vi.spyOn(firstPreload, "load").mockImplementation(() => {}) : null;

    // Advance through the desktop trim window.
    for (let step = 0; step < 18; step += 1) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      });
    }

    expect(preloadPause).toHaveBeenCalled();
    expect(preloadLoad).toHaveBeenCalled();
    expect(container.querySelectorAll("[data-reel-index]").length).toBeLessThanOrEqual(34);
    expect(container.querySelector('[data-testid="reels-video-player"]')?.getAttribute("data-photo-id")).toBe("v19");
  });
});
