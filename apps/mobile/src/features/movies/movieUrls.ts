/** URL builders and pure helpers for the standalone movie library. */

export type VttCue = {
  start: number;
  end: number;
  text: string;
};

function trimBase(serverUrl: string): string {
  return serverUrl.replace(/\/+$/, "");
}

export function movieStreamUrl(serverUrl: string, movieId: number): string {
  return `${trimBase(serverUrl)}/api/windows/movies/${movieId}/stream/`;
}

export function moviePosterUrl(serverUrl: string, movieId: number): string {
  return `${trimBase(serverUrl)}/api/windows/movies/${movieId}/poster/`;
}

export function movieSubtitleUrl(serverUrl: string, movieId: number, subIndex: number): string {
  return `${trimBase(serverUrl)}/api/windows/movies/${movieId}/subtitles/${subIndex}/`;
}

export function formatMovieDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${total}s`;
}

export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(mins)}:${pad(secs)}`;
  return `${mins}:${pad(secs)}`;
}

export function movieProgressRatio(positionSec: number, durationSec: number): number {
  if (!Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0 || positionSec <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, positionSec / durationSec));
}

function parseVttTime(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  const parts = cleaned.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) {
    const [h, m, s] = parts;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const [m, s] = parts;
    return m * 60 + s;
  }
  return null;
}

/**
 * Lightweight, crash-proof WebVTT parser for client-side subtitle overlay.
 * Returns an empty array for empty or malformed subtitle payloads.
 */
export function parseWebVtt(vttText: string): VttCue[] {
  if (!vttText || typeof vttText !== "string") return [];
  const normalized = vttText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: VttCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) continue;
    if (lines[0].startsWith("WEBVTT") || lines[0].startsWith("NOTE")) continue;

    const timeLineIdx = lines.findIndex((line) => line.includes("-->"));
    if (timeLineIdx === -1) continue;

    const [rawStart, rawEndRest] = lines[timeLineIdx].split("-->");
    if (!rawStart || !rawEndRest) continue;
    const rawEnd = rawEndRest.trim().split(/\s+/)[0] ?? "";
    const start = parseVttTime(rawStart);
    const end = parseVttTime(rawEnd);
    if (start === null || end === null || end < start) continue;

    const text = lines
      .slice(timeLineIdx + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!text) continue;
    cues.push({ start, end, text });
  }

  return cues;
}

export function findActiveCue(cues: readonly VttCue[], positionSec: number): string | null {
  for (const cue of cues) {
    if (positionSec >= cue.start && positionSec <= cue.end) {
      return cue.text;
    }
  }
  return null;
}
