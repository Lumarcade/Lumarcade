import { z } from "zod";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";

export const SettingsModeSchema = z.enum(["simple", "full"]);
export type SettingsMode = z.infer<typeof SettingsModeSchema>;

/**
 * Persists the user's preferred settings complexity ("simple" by default for
 * everyday users, "full" to expand all advanced/ops cards).
 */
export function useSettingsMode() {
  const [mode, setMode] = useStoredState(STORAGE_KEYS.settingsMode, SettingsModeSchema, "simple");
  return {
    mode,
    setMode: (next: SettingsMode) => setMode(() => next),
    isFull: mode === "full",
  };
}
