import { beforeEach, describe, expect, it } from "vitest";
import { clearReelsSession, loadReelsSession, REELS_SESSION_TTL_MS, saveReelsSession } from "./reelsSession";

describe("reelsSession", () => {
  beforeEach(() => {
    clearReelsSession();
  });

  it("saves and restores a snapshot within the 5-minute TTL", () => {
    const t0 = 1_700_000_000_000;
    saveReelsSession(
      {
        orientation: "portrait",
        items: [
          { key: "v1#1", photo: { id: "v1", image_hash: "h1" } },
          { key: "v2#2", photo: { id: "v2", image_hash: "h2" } },
        ],
        activeIndex: 1,
        seenIds: ["v1", "v2"],
        muted: false,
      },
      t0
    );

    const restored = loadReelsSession(t0 + REELS_SESSION_TTL_MS - 1000);
    expect(restored).toEqual({
      userId: null,
      orientation: "portrait",
      items: [
        { key: "v1#1", photo: { id: "v1", image_hash: "h1" } },
        { key: "v2#2", photo: { id: "v2", image_hash: "h2" } },
      ],
      activeIndex: 1,
      seenIds: ["v1", "v2"],
      muted: false,
      savedAt: t0,
    });
  });

  it("rejects and clears a snapshot belonging to a different user", () => {
    const t0 = 1_700_000_000_000;
    saveReelsSession(
      {
        userId: 1,
        orientation: "all",
        items: [{ key: "v1#1", photo: { id: "v1", image_hash: "h1" } }],
        activeIndex: 0,
        seenIds: ["v1"],
        muted: true,
      },
      t0
    );

    expect(loadReelsSession(t0 + 1000, 1)?.userId).toBe(1);
    expect(loadReelsSession(t0 + 1000, 2)).toBeNull();
    expect(loadReelsSession(t0 + 1000, 1)).toBeNull();
  });

  it("expires and clears snapshots older than 5 minutes", () => {
    const t0 = 1_700_000_000_000;
    saveReelsSession(
      {
        orientation: "all",
        items: [{ key: "v1#1", photo: { id: "v1", image_hash: "h1" } }],
        activeIndex: 0,
        seenIds: ["v1"],
        muted: true,
      },
      t0
    );

    expect(loadReelsSession(t0 + REELS_SESSION_TTL_MS + 1)).toBeNull();
    expect(loadReelsSession(t0 + 1000)).toBeNull();
  });

  it("trims stored items to 50 while preserving the active item index", () => {
    const items = Array.from({ length: 70 }, (_, idx) => ({
      key: `v${idx}#${idx}`,
      photo: { id: `v${idx}`, image_hash: `h${idx}` },
    }));
    const t0 = 1_700_000_000_000;
    saveReelsSession(
      {
        orientation: "landscape",
        items,
        activeIndex: 45,
        seenIds: items.map(entry => entry.photo.id),
        muted: true,
      },
      t0
    );

    const restored = loadReelsSession(t0 + 1000);
    expect(restored?.items).toHaveLength(50);
    expect(restored?.items[restored.activeIndex]?.photo.id).toBe("v45");

    clearReelsSession();
    expect(loadReelsSession(t0 + 1000)).toBeNull();
  });
});
