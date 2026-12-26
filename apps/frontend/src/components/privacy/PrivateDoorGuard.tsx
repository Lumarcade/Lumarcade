import { Button } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fetchPrivateDoorStatus } from "../../api_client/vault";
import { watchPageActivity } from "../../util/pageActivity";
import { isPrivateDoor } from "../../util/privateDoor";
import { clearUserSessionStorage } from "../../util/storage";
import classes from "./PrivateDoorGuard.module.css";

export const PrivateDoorCovered = createContext(false);

export function PrivateDoorGuard({ children }: Readonly<{ children: ReactNode }>) {
  return isPrivateDoor() ? <Guard>{children}</Guard> : children;
}

function Guard({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<() => void>(() => {});
  const [phase, setPhase] = useState<"open" | "checking" | "failed" | "locked">("open");

  useLayoutEffect(() => {
    const cover = dialog.current;
    if (!cover) return;
    let generation = 0;
    let timeout: number | undefined;
    const invalidate = () => {
      window.clearTimeout(timeout);
      generation += 1;
    };
    const suspend = () => {
      invalidate();
      // Enter the browser's top layer synchronously, even over a fullscreen player.
      if (!cover.open) {
        try {
          cover.showModal();
        } catch {
          // A closing document or a browser without modal dialogs still needs an opaque cover.
          cover.setAttribute("open", "");
        }
      }
      setPhase("checking");
      document.querySelectorAll<HTMLMediaElement>("video, audio").forEach(media => {
        // Reels saves its own playing/paused state before pausing in the same event.
        if (!media.closest("[data-active-reel]")) media.pause();
      });
    };
    const verify = async () => {
      if (document.visibilityState !== "visible") return;
      invalidate();
      const attempt = generation;
      setPhase("checking");
      timeout = window.setTimeout(() => {
        invalidate();
        setPhase("failed");
      }, 10000);
      try {
        const status = await fetchPrivateDoorStatus();
        if (generation !== attempt || document.visibilityState !== "visible") return;
        if (!status.unlocked) {
          setPhase("locked");
          return;
        }
        if (cover.close) cover.close();
        else cover.removeAttribute("open");
        setPhase("open");
      } catch {
        if (generation === attempt) setPhase("failed");
      } finally {
        if (generation === attempt) window.clearTimeout(timeout);
      }
    };
    retry.current = () => void verify();
    const stop = watchPageActivity(suspend, retry.current);
    const blockPlay = (event: Event) => {
      if (cover.open && event.target instanceof HTMLMediaElement) event.target.pause();
    };
    document.addEventListener("play", blockPlay, true);
    return () => {
      invalidate();
      stop();
      document.removeEventListener("play", blockPlay, true);
    };
  }, []);

  const unlock = () => {
    client.clear();
    clearUserSessionStorage();
    window.location.replace(window.location.href);
  };
  return (
    <PrivateDoorCovered value={phase !== "open"}>
      {children}
      <dialog
        ref={dialog}
        className={classes.cover}
        onCancel={event => event.preventDefault()}
        aria-labelledby="door-status"
      >
        <div id="door-status" role="status">
          {phase === "failed"
            ? t("doorGuard.failed")
            : phase === "locked"
              ? t("doorGuard.locked")
              : t("doorGuard.checking")}
        </div>
        {phase === "failed" && <Button onClick={() => retry.current()}>{t("doorGuard.retry")}</Button>}
        {phase === "locked" && <Button onClick={unlock}>{t("doorGuard.unlock")}</Button>}
      </dialog>
    </PrivateDoorCovered>
  );
}
