/**
 * The check before an upload (1.6.0.55): which of the chosen files the library
 * already holds, so the page can say "12 of 40 are new" before sending any.
 */
import { describe, expect, it, vi } from "vitest";
import { preflight } from "./preflight";

const stubs = vi.hoisted(() => ({
  md5: vi.fn<(file: File, isCancelled?: () => boolean) => Promise<string>>(),
  exists: vi.fn<(md5: string, userId: number) => Promise<{ exists: boolean; photo_id?: string | null }>>(),
}));

vi.mock("./chunkedUpload", () => ({ calculateMD5: stubs.md5 }));
vi.mock("../../api_client/upload", () => ({ uploadExists: stubs.exists }));

const file = (name: string) => new File([name], name, { type: "image/jpeg" });

describe("preflight", () => {
  it("splits the chosen files into the new ones and the ones already held", async () => {
    stubs.md5.mockImplementation(async f => `md5-${f.name}`);
    stubs.exists.mockImplementation(async md5 => ({ exists: md5.includes("old") }));

    const result = await preflight([file("old-1.jpg"), file("new-1.jpg"), file("old-2.jpg")], 7);

    expect(result.fresh.map(f => f.name).sort()).toEqual(["new-1.jpg"]);
    expect(result.existing.map(f => f.name).sort()).toEqual(["old-1.jpg", "old-2.jpg"]);
    expect(result.failed).toEqual([]);
  });

  it("reports progress once per file", async () => {
    stubs.md5.mockImplementation(async f => `md5-${f.name}`);
    stubs.exists.mockImplementation(async () => ({ exists: true }));
    const seen: number[] = [];

    await preflight([file("a.jpg"), file("b.jpg")], 7, {
      onProgress: progress => seen.push(progress.done),
      concurrency: 1,
    });

    expect(seen).toEqual([1, 2]);
  });

  it("lists a file it cannot read instead of dropping it", async () => {
    stubs.md5.mockImplementation(async f => {
      if (f.name === "bad.jpg") throw new Error("unreadable");
      return `md5-${f.name}`;
    });
    stubs.exists.mockImplementation(async () => ({ exists: false }));

    const result = await preflight([file("good.jpg"), file("bad.jpg")], 7);

    expect(result.fresh.map(f => f.name)).toEqual(["good.jpg"]);
    expect(result.failed.map(f => f.name)).toEqual(["bad.jpg"]);
  });

  it("stops without classifying the rest when cancelled", async () => {
    stubs.md5.mockImplementation(async f => `md5-${f.name}`);
    stubs.exists.mockImplementation(async () => ({ exists: false }));
    // Cancelled after the first answer: the remaining files are left alone.
    const isCancelled = vi.fn<() => boolean>().mockReturnValueOnce(false).mockReturnValue(true);

    const result = await preflight([file("a.jpg"), file("b.jpg"), file("c.jpg")], 7, {
      isCancelled,
      concurrency: 1,
    });

    expect(result.fresh).toHaveLength(1);
    expect(result.failed).toEqual([]);
  });
});

it("sends one copy when names differ but hashes match in a concurrent selection", async () => {
  stubs.md5.mockResolvedValue("same");
  stubs.exists.mockResolvedValue({ exists: false });
  const result = await preflight([file("a.mov"), file("b.mov")], 7);
  expect(result.fresh).toHaveLength(1);
  expect(result.existing).toHaveLength(1);
  expect(stubs.exists).toHaveBeenLastCalledWith("same", 7, { owner: 7 });
});
