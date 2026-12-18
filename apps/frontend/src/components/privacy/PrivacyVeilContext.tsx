import { useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useLockVaultMutation } from "../../api_client/vault/hooks";
import { isPrivateDoor } from "../../util/privateDoor";
import { clearUserSessionStorage, STORAGE_KEYS, useStoredState } from "../../util/storage";

export type DisguiseMode = "clock" | "notes";
export type BossHotkey = "double_esc" | "alt_b" | "ctrl_shift_h";

const PrivacyVeilConfigSchema = z.object({
  disguise: z.enum(["clock", "notes"]).catch("clock"),
  hotkey: z.enum(["double_esc", "alt_b", "ctrl_shift_h"]).catch("double_esc"),
  notesText: z.string().catch(""),
});

export type PrivacyVeilConfig = z.infer<typeof PrivacyVeilConfigSchema>;

const DEFAULT_CONFIG: PrivacyVeilConfig = {
  disguise: "clock",
  hotkey: "double_esc",
  notesText: "",
};

type PrivacyVeilContextValue = Readonly<{
  veiled: boolean;
  config: PrivacyVeilConfig;
  setConfig: (patch: Partial<PrivacyVeilConfig>) => void;
  activateVeil: () => void;
  deactivateVeil: () => void;
  toggleVeil: () => void;
}>;

const PrivacyVeilContext = createContext<PrivacyVeilContextValue | null>(null);

const DOUBLE_ESC_MS = 450;

export function pauseAndMuteAllMedia() {
  const mediaElements = document.querySelectorAll<HTMLMediaElement>("video, audio");
  mediaElements.forEach(el => {
    try {
      el.muted = true;
      el.pause();
    } catch {
      // Ignore media elements in detached or restricted states.
    }
  });
}

export function PrivacyVeilProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  // Keep the decision stable across rotation and window resizing.
  if (typeof navigator !== "undefined" && /Android|iPhone|iPod|Windows Phone/i.test(navigator.userAgent)) {
    return children;
  }
  return <DesktopPrivacyVeilProvider>{children}</DesktopPrivacyVeilProvider>;
}

function DesktopPrivacyVeilProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [veiled, setVeiled] = useState(false);
  const [config, setStoredConfig] = useStoredState(
    STORAGE_KEYS.privacyVeilConfig,
    PrivacyVeilConfigSchema,
    DEFAULT_CONFIG
  );
  const lastEscRef = useRef(0);
  const doorLockedOnVeilRef = useRef(false);
  const lockVault = useLockVaultMutation();
  const queryClient = useQueryClient();

  const setConfig = useCallback(
    (patch: Partial<PrivacyVeilConfig>) => {
      setStoredConfig(prev => ({ ...prev, ...patch }));
    },
    [setStoredConfig]
  );

  const activateVeil = useCallback(() => {
    pauseAndMuteAllMedia();
    setVeiled(true);
    if (isPrivateDoor() && !doorLockedOnVeilRef.current) {
      doorLockedOnVeilRef.current = true;
      lockVault.mutate(undefined, {
        onError: () => {
          // Best-effort background lock; veil still covers the screen immediately.
        },
      });
    }
  }, [lockVault]);

  const deactivateVeil = useCallback(() => {
    setVeiled(false);
    if (doorLockedOnVeilRef.current && isPrivateDoor()) {
      doorLockedOnVeilRef.current = false;
      queryClient.clear();
      clearUserSessionStorage();
      window.location.replace(window.location.href);
    }
  }, [queryClient]);

  const toggleVeil = useCallback(() => {
    if (veiled) deactivateVeil();
    else activateVeil();
  }, [veiled, activateVeil, deactivateVeil]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inEditable =
        target !== null && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (config.hotkey === "double_esc" && event.key === "Escape") {
        // Allow typing in the notes disguise textarea without double-Esc surprises unless pressed rapidly.
        const now = Date.now();
        if (now - lastEscRef.current <= DOUBLE_ESC_MS) {
          lastEscRef.current = 0;
          event.preventDefault();
          toggleVeil();
        } else {
          lastEscRef.current = now;
        }
        return;
      }

      if (inEditable) return;

      if (
        config.hotkey === "alt_b" &&
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        toggleVeil();
      } else if (
        config.hotkey === "ctrl_shift_h" &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "h"
      ) {
        event.preventDefault();
        toggleVeil();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [config.hotkey, toggleVeil]);

  return (
    <PrivacyVeilContext.Provider value={{ veiled, config, setConfig, activateVeil, deactivateVeil, toggleVeil }}>
      {children}
    </PrivacyVeilContext.Provider>
  );
}

export function useOptionalPrivacyVeil() {
  return useContext(PrivacyVeilContext);
}

export function usePrivacyVeil() {
  const ctx = useContext(PrivacyVeilContext);
  if (!ctx) {
    throw new Error("usePrivacyVeil must be used within PrivacyVeilProvider");
  }
  return ctx;
}
