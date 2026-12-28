import { I18nManager } from "react-native";
import { useSettingsStore } from "@/stores/settings";
import i18n, { changeAppLanguage, detectSystemLocale, resolveInitialLocale, startupLocale } from "@/i18n";
import { en } from "@/i18n/locales/en";
import { zh_Hans } from "@/i18n/locales/zh_Hans";

function collectLeafStrings(obj: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj !== "object" || obj === null) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out[key] = v;
    } else if (v && typeof v === "object") {
      Object.assign(out, collectLeafStrings(v, key));
    }
  }
  return out;
}

function placeholdersOf(text: string): string[] {
  return [...text.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()).sort();
}

describe("app language", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    useSettingsStore.setState({ locale: "en" });
  });

  it("moves a stored language without a bundle back to English, left to right", () => {
    const forceRTL = jest.spyOn(I18nManager, "forceRTL");
    useSettingsStore.setState({ locale: "ar" });
    expect(startupLocale()).toBe("en");
    expect(useSettingsStore.getState().locale).toBe("en");
    expect(forceRTL).toHaveBeenCalledWith(false);
  });

  it("keeps a stored language that has a bundle", () => {
    const forceRTL = jest.spyOn(I18nManager, "forceRTL");
    useSettingsStore.setState({ locale: "en" });
    expect(startupLocale()).toBe("en");
    expect(forceRTL).not.toHaveBeenCalled();
  });

  it("keeps German, French, and Simplified Chinese and shows their text", async () => {
    useSettingsStore.setState({ locale: "fr" });
    expect(startupLocale()).toBe("fr");
    await changeAppLanguage("de");
    expect(i18n.language).toBe("de");
    expect(i18n.t("common.cancel")).toBe("Abbrechen");
    await changeAppLanguage("fr");
    expect(i18n.t("common.cancel")).toBe("Annuler");
    await changeAppLanguage("zh_Hans");
    expect(i18n.language).toBe("zh_Hans");
    expect(i18n.t("common.cancel")).toBe("取消");
    await changeAppLanguage("en");
  });

  it("switches to English when asked for a language without a bundle", async () => {
    await changeAppLanguage("ur");
    expect(i18n.language).toBe("en");
  });

  it("maps system locale tags to bundled locales", () => {
    expect(detectSystemLocale("zh-CN")).toBe("zh_Hans");
    expect(detectSystemLocale("zh_Hans_CN")).toBe("zh_Hans");
    expect(detectSystemLocale("de-DE")).toBe("de");
    expect(detectSystemLocale("fr-FR")).toBe("fr");
    expect(detectSystemLocale("ja-JP")).toBe("en");
  });

  it("respects saved preference in resolveInitialLocale", () => {
    expect(resolveInitialLocale(true, "zh_Hans", "en-US")).toBe("zh_Hans");
    expect(resolveInitialLocale(true, "en", "zh-CN")).toBe("en");
  });

  it("has complete zh_Hans translations with matching placeholders for every en key", () => {
    const enLeaves = collectLeafStrings(en);
    const zhLeaves = collectLeafStrings(zh_Hans);
    expect(Object.keys(zhLeaves).sort()).toEqual(Object.keys(enLeaves).sort());
    for (const [key, enVal] of Object.entries(enLeaves)) {
      const zhVal = zhLeaves[key];
      expect(zhVal.trim().length).toBeGreaterThan(0);
      expect(placeholdersOf(zhVal)).toEqual(placeholdersOf(enVal));
    }
  });
});
