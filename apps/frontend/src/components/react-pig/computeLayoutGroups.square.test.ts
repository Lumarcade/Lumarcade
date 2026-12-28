import { describe, expect, it } from "vitest";
import computeLayout from "./computeLayout";
import computeLayoutGroups from "./computeLayoutGroups";

const baseSettings = {
  gridGap: 4,
  headerSize: "normal" as const,
  breakpoint: 800,
  groupGapSm: 16,
  groupGapLg: 24,
  gridLayout: "square" as const,
};

describe("square grid layout (no timeline headers)", () => {
  it("lays out items across multiple date groups as one continuous 1:1 square grid", () => {
    const groups = [
      {
        date: "2026-12-07",
        location: "",
        items: [
          { id: "1", aspectRatio: 1.77 },
          { id: "2", aspectRatio: 0.56 },
        ],
      },
      {
        date: "2026-12-06",
        location: "",
        items: [
          { id: "3", aspectRatio: 1.5 },
          { id: "4", aspectRatio: 0.75 },
          { id: "5", aspectRatio: 1.0 },
        ],
      },
    ];

    const { imageData } = computeLayoutGroups({
      imageData: groups,
      settings: baseSettings,
      wrapperWidth: 1000,
      scaleOfImages: 1,
    });

    const allTiles = imageData.flatMap(g => g.items);
    expect(allTiles).toHaveLength(5);
    // Every tile is a 1:1 square of identical size, starting at y=0 (no date header space).
    const firstWidth = allTiles[0]?.style.width;
    expect(firstWidth).toBeGreaterThan(0);
    for (const tile of allTiles) {
      expect(tile.style.width).toBe(firstWidth);
      expect(tile.style.height).toBe(firstWidth);
    }
    expect(allTiles[0]?.style.translateY).toBe(0);
    // Item 3 (from day 2) continues directly on row 0 right after item 2 (from day 1).
    expect(allTiles[2]?.style.translateY).toBe(0);
    expect(allTiles[2]?.style.translateX).toBeGreaterThan(allTiles[1]?.style.translateX ?? 0);
  });

  it("lays out flat lists as uniform 1:1 squares when gridLayout is square", () => {
    const items = [
      { id: "a", aspectRatio: 2.0 },
      { id: "b", aspectRatio: 0.5 },
      { id: "c", aspectRatio: 1.33 },
    ];
    const { imageData } = computeLayout({
      imageData: items,
      settings: { gridGap: 4, gridLayout: "square" },
      wrapperWidth: 900,
      scaleOfImages: 1,
    });
    expect(imageData).toHaveLength(3);
    expect(imageData[0]?.style.width).toBe(imageData[0]?.style.height);
    expect(imageData[1]?.style.width).toBe(imageData[0]?.style.width);
    expect(imageData[2]?.style.width).toBe(imageData[0]?.style.width);
  });

  it("uses consistent integer rounding for tile size and translates across layouts", () => {
    const groups = [
      {
        date: "2026-12-07",
        location: "",
        items: [
          { id: "1", aspectRatio: 1.3333 },
          { id: "2", aspectRatio: 0.7777 },
          { id: "3", aspectRatio: 1.618 },
          { id: "4", aspectRatio: 1.2 },
          { id: "5", aspectRatio: 0.9 },
        ],
      },
      {
        date: "2026-12-06",
        location: "",
        items: [{ id: "6", aspectRatio: 1.3333 }],
      },
    ];

    for (const gridLayout of ["standard", "compact", "square"] as const) {
      const { imageData } = computeLayoutGroups({
        imageData: groups,
        settings: { ...baseSettings, gridLayout },
        wrapperWidth: 1003,
        scaleOfImages: 1,
      });
      const allTiles = imageData.flatMap(g => g.items);
      for (const tile of allTiles) {
        expect(Number.isInteger(tile.style.width)).toBe(true);
        expect(Number.isInteger(tile.style.height)).toBe(true);
        expect(Number.isInteger(tile.style.translateX)).toBe(true);
        expect(Number.isInteger(tile.style.translateY)).toBe(true);
      }
    }
  });
});
