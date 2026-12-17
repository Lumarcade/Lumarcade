/**
 * The clustering's own names for people, in the reader's language (1.6.0.47).
 *
 * Clustering names what it finds "Unknown 01", "Unknown 02"… and the catch-all
 * grouping "Unknown"; those are English words in a Chinese page. This is a
 * display name only: the stored name, the rename box, the search words and the
 * links keep what the server has, so naming a person still works exactly as
 * before.
 */
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

/** The catch-all grouping of faces no cluster claims. */
const UNKNOWN_SENTINELS = new Set(["Unknown", "unknown"]);

/** "Unknown 12" and the sentinel, in Chinese; anything else is a real name. */
export function personLabel(name: string, locale: string): string {
  if (!locale.toLowerCase().startsWith("zh")) {
    return name;
  }
  if (UNKNOWN_SENTINELS.has(name) || /^Unknown(?:\s+\d+|\s*-\s*Other)?$/i.test(name)) {
    return "未命名";
  }
  return name;
}

/** `personLabel` for the current language. */
export function usePersonLabel(): (name: string) => string {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? "en";
  return useCallback((name: string) => personLabel(name, locale), [locale]);
}
