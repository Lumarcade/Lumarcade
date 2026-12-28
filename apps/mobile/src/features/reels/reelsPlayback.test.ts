import {
  REELS_KEEP_BEHIND,
  REELS_MAX_WINDOW,
  REELS_RATE_STORAGE_KEY,
  computeTrimCount,
  createPositionStore,
  loadPlaybackRate,
  nextPlaybackRate,
  savePlaybackRate,
} from "./reelsPlayback";

const kv = jest.requireMock<{ __store: Map<string, string>; __reset: () => void }>("expo-sqlite/kv-store");

describe("reelsPlayback", () => {
  beforeEach(() => {
    kv.__reset();
  });

  it("persists and restores playback rate", () => {
    expect(loadPlaybackRate()).toBe(1);
    savePlaybackRate(1.5);
    expect(kv.__store.get(REELS_RATE_STORAGE_KEY)).toBe("1.5");
    expect(loadPlaybackRate()).toBe(1.5);
  });

  it("falls back to 1x for invalid stored rates", () => {
    kv.__store.set(REELS_RATE_STORAGE_KEY, "99");
    expect(loadPlaybackRate()).toBe(1);
  });

  it("cycles playback rates in order", () => {
    expect(nextPlaybackRate(0.75)).toBe(1);
    expect(nextPlaybackRate(1)).toBe(1.25);
    expect(nextPlaybackRate(1.25)).toBe(1.5);
    expect(nextPlaybackRate(1.5)).toBe(2);
    expect(nextPlaybackRate(2)).toBe(0.75);
  });

  it("keeps queue bounded with computeTrimCount", () => {
    expect(computeTrimCount(REELS_MAX_WINDOW, 15)).toBe(0);
    expect(computeTrimCount(REELS_MAX_WINDOW + 5, REELS_KEEP_BEHIND)).toBe(0);
    expect(computeTrimCount(REELS_MAX_WINDOW + 5, REELS_KEEP_BEHIND + 10)).toBe(5);
    expect(computeTrimCount(REELS_MAX_WINDOW + 10, REELS_KEEP_BEHIND + 3)).toBe(3);
  });

  it("stores and evicts resume positions within cap", () => {
    const store = createPositionStore(2);
    store.set("a", 12.5);
    store.set("b", 4.2);
    expect(store.get("a")).toBe(12.5);
    store.set("c", 8.0);
    expect(store.size()).toBe(2);
    expect(store.get("a")).toBe(0);
    expect(store.get("b")).toBe(4.2);
    expect(store.get("c")).toBe(8.0);
    store.clear("b");
    expect(store.get("b")).toBe(0);
  });
});
