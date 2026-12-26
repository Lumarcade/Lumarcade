import { describe, expect, it } from "vitest";
import { naturalSearch } from "./naturalSearch";

const parse = (s: string, removed: string[] = []) => naturalSearch(s, removed, new Date(2026, 0, 3));
describe("natural search", () => {
  it("intersects season, location and type", () => {
    const s = "去年夏天在上海拍的视频";
    expect(parse(s)).toMatchObject({
      fields: { taken_after: "2025-06-01", taken_before: "2025-08-31", location_text: "上海" },
      media: "videos",
      term: "",
    });
    expect(parse(s, ["location"]).fields).not.toHaveProperty("location_text");
    expect(parse(s, ["media"]).media).toBeUndefined();
    expect(parse(s, ["all"])).toMatchObject({ term: s, conditions: [] });
  });
  it("rolls months, weeks and winter across years", () => {
    expect(parse("上个月带火车票文字的截图")).toMatchObject({
      fields: { taken_after: "2025-12-01", taken_before: "2025-12-31", ocr_text: "火车票" },
      media: "screenshots",
      term: "",
    });
    expect(parse("2024 年冬天的照片")).toMatchObject({
      fields: { taken_after: "2024-12-01", taken_before: "2025-02-28" },
      media: "photos",
      term: "",
    });
    expect(parse("最近一周的发票截图")).toMatchObject({
      fields: { taken_after: "2025-12-28", taken_before: "2026-01-03", ocr_text: "发票" },
      media: "screenshots",
      term: "",
    });
  });
  it("keeps names, free words, English and literal filenames", () => {
    expect(parse("去年和小明的海边照片")).toMatchObject({ fields: { person_text: "小明" }, term: "海边" });
    expect(parse("videos in Shanghai last summer")).toMatchObject({
      fields: { location_text: "Shanghai", taken_after: "2025-06-01" },
      media: "videos",
      term: "",
    });
    for (const raw of ["上海", "视频", "去年夏天.jpg", "2024年_照片.png", "beach"])
      expect(parse(raw)).toMatchObject({ term: raw, conditions: [] });
  });
});
