import { useSyncExternalStore } from "react";
import { z } from "zod";
import { readStored, STORAGE_KEYS, subscribeStored, writeStored } from "../../util/storage";

export const SettingsModeSchema = z.enum(["simple", "full"]);
export type SettingsMode = z.infer<typeof SettingsModeSchema>;

/**
 * Persists the user's preferred settings complexity ("simple" by default for
 * everyday users, "full" to expand all advanced/ops cards).
 */
const subscribe = (listener: () => void) => subscribeStored(STORAGE_KEYS.settingsMode, listener);
const snapshot = (): SettingsMode => readStored(STORAGE_KEYS.settingsMode, SettingsModeSchema, "simple");

export function useSettingsMode() {
  const mode = useSyncExternalStore<SettingsMode>(subscribe, snapshot, () => "simple");
  return {
    mode,
    setMode: (next: SettingsMode) => writeStored(STORAGE_KEYS.settingsMode, next),
    isFull: mode === "full",
  };
}
