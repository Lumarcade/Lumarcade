import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "./en/translation.json";
import zhHans from "./zh_Hans/translation.json";

type NestedRecord = { [key: string]: string | NestedRecord };

function flatten(obj: NestedRecord, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out[next] = value;
    } else if (value && typeof value === "object") {
      Object.assign(out, flatten(value, next));
    }
  }
  return out;
}

const BRAND_OR_TECH_ALLOWLIST = new Set([
  "Lumarcade",
  "LibrePhotos",
  "Nextcloud",
  "GitHub",
  "ComfyUI",
  "Cloudflare",
  "Tailscale",
  "WireGuard",
  "EXIF",
  "OCR",
  "ISO",
  "GB",
  "MB",
  "TB",
  "KB",
  "URL",
  "HTTP",
  "HTTPS",
  "QR",
  "JSON",
  "CSV",
  "PDF",
  "SVG",
  "XMP",
  "UTC",
  "FPS",
  "VRAM",
  "GPU",
  "CPU",
  "AI",
  "HOG",
  "CNN",
  "Google Takeout JSON",
  "CC BY 4.0",
  "CC BY-SA 4.0",
  "CC BY-NC 4.0",
  "CC BY-NC-SA 4.0",
  "CC BY-ND 4.0",
  "CC BY-NC-ND 4.0",
  "CC0 1.0",
  "https://",
  "my-family-album",
  "2026-06",
  "Alt + B",
  "Ctrl + Shift + H",
]);

function stripPlaceholders(value: string): string {
  return value.replace(/\{\{[^}]+\}\}/g, "").trim();
}

function isUntranslatedEnglish(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || BRAND_OR_TECH_ALLOWLIST.has(trimmed)) return false;
  const withoutVars = stripPlaceholders(trimmed);
  if (!withoutVars || BRAND_OR_TECH_ALLOWLIST.has(withoutVars)) return false;
  // Contains CJK characters -> translated
  if (/[\u4e00-\u9fff]/.test(trimmed)) return false;
  // Purely non-letter symbols/numbers/units (e.g. "100%", "✓", "f/", "mm", "° ·")
  if (!/[A-Za-z]{2,}/.test(withoutVars)) return false;
  const cleaned = withoutVars.replace(/\b(mm|px|ms|GB|MB|KB|TB|s|f)\b/g, "").trim();
  return /[A-Za-z]{2,}/.test(cleaned);
}

function collectTsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) {
      results.push(full);
    }
  }
  return results;
}

describe("i18n zh_Hans completeness & anti-regression gate", () => {
  const flatEn = flatten(en as NestedRecord);
  const flatZh = flatten(zhHans as NestedRecord);

  it("has no missing keys in zh_Hans compared to en", () => {
    const missing = Object.keys(flatEn).filter(key => !(key in flatZh));
    expect(missing).toEqual([]);
  });

  it("has no untranslated English values in zh_Hans", () => {
    const untranslated = Object.entries(flatZh)
      .filter(([, val]) => isUntranslatedEnglish(val))
      .map(([key, val]) => `${key}: ${val}`);
    expect(untranslated).toEqual([]);
  });

  it("has no raw multi-word English JSX text in customized UI modules", () => {
    const srcRoot = path.resolve(__dirname, "..");
    const watchedDirs = [
      "components/menubars",
      "components/reels",
      "components/vault",
      "components/privacy",
      "components/photolist",
      "components/settings",
      "components/album",
      "components/lightbox",
    ];
    const multiWordEnglishJsx = />\s*([A-Z][a-z]+(?:\s+[A-Za-z]+)+)\s*</g;
    const violations: string[] = [];

    for (const relDir of watchedDirs) {
      for (const file of collectTsxFiles(path.join(srcRoot, relDir))) {
        const content = fs.readFileSync(file, "utf-8");
        const lines = content.split(/\r?\n/);
        lines.forEach((line, idx) => {
          const trimmed = line.trim();
          if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
          for (const match of line.matchAll(multiWordEnglishJsx)) {
            const text = (match[1] ?? "").trim();
            if (!BRAND_OR_TECH_ALLOWLIST.has(text)) {
              violations.push(`${path.relative(srcRoot, file)}:${idx + 1}: "${text}"`);
            }
          }
        });
      }
    }

    expect(violations).toEqual([]);
  });
});
