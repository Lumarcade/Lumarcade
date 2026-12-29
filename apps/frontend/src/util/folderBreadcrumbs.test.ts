import { describe, expect, it } from "vitest";
import { buildFolderBreadcrumbs } from "./folderBreadcrumbs";

describe("buildFolderBreadcrumbs", () => {
  it("builds Windows breadcrumbs starting at the longest matching library root", () => {
    expect(buildFolderBreadcrumbs("D:\\Photos\\2025/Trip", ["D:\\Photos", "E:\\Archive"])).toEqual([
      { label: "D:\\Photos", path: "D:\\Photos" },
      { label: "2025", path: "D:\\Photos\\2025" },
      { label: "Trip", path: "D:\\Photos\\2025\\Trip" },
    ]);
  });

  it("handles case-insensitive Windows root matching and drive roots", () => {
    expect(buildFolderBreadcrumbs("d:\\photos\\2025", ["D:\\Photos"])).toEqual([
      { label: "D:\\Photos", path: "D:\\Photos" },
      { label: "2025", path: "D:\\Photos\\2025" },
    ]);
    expect(buildFolderBreadcrumbs("D:\\2025", ["D:\\"])).toEqual([
      { label: "D:\\", path: "D:\\" },
      { label: "2025", path: "D:\\2025" },
    ]);
  });

  it("handles POSIX paths", () => {
    expect(buildFolderBreadcrumbs("/data/photos/2025/summer", ["/data/photos"])).toEqual([
      { label: "/data/photos", path: "/data/photos" },
      { label: "2025", path: "/data/photos/2025" },
      { label: "summer", path: "/data/photos/2025/summer" },
    ]);
  });
});
