import { Media } from "@librephotos/api-client";
import { describe, expect, it } from "vitest";
import { tempPigPhoto } from "../../util/util";
import { albumGroups } from "./albumView";

describe("album view", () => {
  const photo = { ...tempPigPhoto("p"), isTemp: false };
  const video = { ...tempPigPhoto("v"), type: Media.VIDEO, isTemp: false };
  const days = [
    { date: "2025-06-01", location: null, items: [photo, video] },
    { date: "2024-03-01", location: null, items: [photo] },
    { date: null, location: null, items: [video] },
  ];
  it("filters before flattening and drops empty days", () => {
    expect(albumGroups(days, "videos", false).flatMap(day => day.items)).toEqual([video, video]);
    expect(albumGroups(days, "photos", false)).toHaveLength(2);
    expect(albumGroups(days, "videos", false)).toHaveLength(2);
  });
  it("reverses days and items without changing the cache or moving undated items", () => {
    const result = albumGroups(days, "all", true);
    expect(result.map(day => day.date)).toEqual(["2024-03-01", "2025-06-01", null]);
    expect(result[1]?.items).toEqual([video, photo]);
    expect(days[0]?.items).toEqual([photo, video]);
  });
});
