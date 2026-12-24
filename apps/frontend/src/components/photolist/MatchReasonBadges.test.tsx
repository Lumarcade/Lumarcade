import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import { MatchReasonBadges } from "./MatchReasonBadges";

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

async function renderBadges(reasons?: string[] | null) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<MatchReasonBadges reasons={reasons} />));
  const group = container.querySelector('[data-testid="match-reason-badges"]');
  const pills = Array.from(container.querySelectorAll('[data-testid="match-reason-badges"] > span')).map(
    el => el.textContent
  );
  const label = group?.getAttribute("aria-label") ?? null;
  await act(async () => root.unmount());
  return { present: group !== null, pills, label };
}

describe("MatchReasonBadges", () => {
  it("renders nothing when reasons are missing, empty, or unknown", async () => {
    expect((await renderBadges(undefined)).present).toBe(false);
    expect((await renderBadges(null)).present).toBe(false);
    expect((await renderBadges([])).present).toBe(false);
    expect((await renderBadges(["unknown_dim"])).present).toBe(false);
  });

  it("renders deduplicated known reasons with accessible summary", async () => {
    const result = await renderBadges(["filename", "ocr", "filename"]);
    expect(result.present).toBe(true);
    expect(result.pills).toEqual(["phototile.matchReason.filename", "phototile.matchReason.ocr"]);
    expect(result.label).toBe("phototile.matchReasonLabel");
  });

  it("caps visible pills at 2 and shows overflow count", async () => {
    const result = await renderBadges(["filename", "ocr", "person", "location"]);
    expect(result.present).toBe(true);
    expect(result.pills).toEqual(["phototile.matchReason.filename", "phototile.matchReason.ocr", "+2"]);
  });
});
