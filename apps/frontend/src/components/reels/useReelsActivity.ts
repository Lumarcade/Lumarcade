import { useContext, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { watchPageActivity } from "../../util/pageActivity";
import { PrivateDoorCovered } from "../privacy/PrivateDoorGuard";

export function useReelsActivity(rootRef: RefObject<HTMLDivElement | null>, key: string | undefined) {
  const covered = useContext(PrivateDoorCovered);
  const [away, setAway] = useState(() => document.visibilityState !== "visible");
  const suspended = covered || away;
  const activeKey = useRef(key);
  activeKey.current = key;
  const [pausedKey, setPausedKey] = useState<string>();
  const checkpoint = useRef<{ video: HTMLVideoElement; time: number } | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let hidden = false;
    const pause = () => {
      hidden = true;
      const video = root.querySelector<HTMLVideoElement>("[data-active-reel] video");
      if (video && checkpoint.current?.video !== video) {
        checkpoint.current = { video, time: video.currentTime };
        setPausedKey(video.paused || video.ended ? activeKey.current : undefined);
      }
      video?.pause();
      setAway(true);
    };
    const stop = watchPageActivity(pause, () => {
      hidden = false;
      setAway(false);
    });
    const blockPlay = (event: Event) => {
      if (hidden && event.target instanceof HTMLVideoElement) event.target.pause();
    };
    root.addEventListener("play", blockPlay, true);
    return () => {
      stop();
      root.removeEventListener("play", blockPlay, true);
    };
  }, [rootRef]);

  useLayoutEffect(() => {
    if (suspended) return;
    const saved = checkpoint.current;
    checkpoint.current = null;
    if (!saved || !saved.video.isConnected) {
      setPausedKey(undefined);
      return;
    }
    const { video, time } = saved;
    // Mobile browsers may discard the current frame while the page is frozen.
    const restore = () => {
      if (time > 0 && video.currentTime === 0 && !video.ended) video.currentTime = time;
    };
    if (video.readyState >= 1) restore();
    else video.addEventListener("loadedmetadata", restore, { once: true });
    return () => video.removeEventListener("loadedmetadata", restore);
  }, [suspended, key]);

  return { suspended, playing: !suspended && key !== pausedKey };
}
