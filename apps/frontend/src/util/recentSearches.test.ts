import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRecentSearches,
  migrateLegacyRecentSearches,
  readRecentSearches,
  recordRecentSearch,
} from "./recentSearches";
import { STORAGE_KEYS } from "./storage";

beforeEach(() => localStorage.clear());

describe("recent searches", () => {
  it("keeps the last eight, newest first, each once whatever its case", () => {
    ["a", "b", "c", "d", "e", "f", "g", "h", "i", "C"].forEach(term => recordRecentSearch("1", term));
    expect(readRecentSearches("1")).toEqual(["C", "i", "h", "g", "f", "e", "d", "b"]);
  });

  it("migrates the previous browser history once to the signed-in account", () => {
    localStorage.setItem(STORAGE_KEYS.recentSearches, JSON.stringify(["filename.jpg", "beach"]));
    migrateLegacyRecentSearches("1");
    migrateLegacyRecentSearches("2");
    expect(readRecentSearches("1")).toEqual(["filename.jpg", "beach"]);
    expect(readRecentSearches("2")).toEqual([]);
  });

  it("keeps each user's searches apart, also when one clears them", () => {
    recordRecentSearch("1", "berlin");
    recordRecentSearch("2", "lisbon");
    clearRecentSearches("1");
    expect(readRecentSearches("1")).toEqual([]);
    expect(readRecentSearches("2")).toEqual(["lisbon"]);
  });

  it.each(["not json", "[1,2]", '{"1":"berlin"}', '{"1":[1,2]}'])("starts over from a broken store: %s", stored => {
    localStorage.setItem(STORAGE_KEYS.recentSearches, stored);
    expect(readRecentSearches("1")).toEqual([]);
    recordRecentSearch("1", "berlin");
    expect(readRecentSearches("1")).toEqual(["berlin"]);
  });
});
