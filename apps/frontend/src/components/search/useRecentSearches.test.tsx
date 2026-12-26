/**
 * The words worth offering again (1.6.0.43): newest first, no duplicates, at most
 * eight, and the four operations the Explore page's row needs.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readRecentSearches } from "../../util/recentSearches";
import { STORAGE_KEYS } from "../../util/storage";
import { MAX_RECENT_SEARCHES, useRecentSearches } from "./useRecentSearches";

vi.mock("../../api_client/auth", () => ({ useAccessToken: () => ({ data: { access: { user_id: 1 } } }) }));

let container: HTMLElement;
let root: Root;
let api: ReturnType<typeof useRecentSearches>;

function Probe() {
  api = useRecentSearches();
  return null;
}

async function render() {
  await act(async () => {
    root.render(<Probe />);
  });
}

const stored = () => readRecentSearches("1");

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(async () => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await render();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
});

describe("recent searches", () => {
  it("neither exposes nor updates history on the private door", async () => {
    const meta = document.createElement("meta");
    meta.name = "lumarcade-private-door";
    meta.content = "1";
    document.head.appendChild(meta);
    const legacy = JSON.stringify(["old"]);
    try {
      localStorage.setItem(STORAGE_KEYS.recentSearches, legacy);
      await act(async () => root.render(null));
      await render();
      await act(async () => {
        api.remember("private");
        api.forget("old");
        api.clear();
      });
      expect(api.searches).toEqual([]);
      expect(localStorage.getItem(STORAGE_KEYS.recentSearches)).toBe(legacy);
    } finally {
      meta.remove();
    }
  });

  it("starts empty", () => {
    expect(api.searches).toEqual([]);
  });

  it("remembers a query first and skips a blank one", async () => {
    await act(async () => api.remember("beach"));
    await act(async () => api.remember("   "));
    expect(stored()).toEqual(["beach"]);
  });

  it("moves a repeated query to the front instead of duplicating it", async () => {
    await act(async () => api.remember("beach"));
    await act(async () => api.remember("Lisbon"));
    await act(async () => api.remember("beach"));
    expect(stored()).toEqual(["beach", "Lisbon"]);
  });

  it("keeps at most eight", async () => {
    for (let index = 0; index < MAX_RECENT_SEARCHES + 3; index += 1) {
      await act(async () => api.remember(`q${index}`));
    }
    expect(stored()).toHaveLength(MAX_RECENT_SEARCHES);
    expect(stored()[0]).toBe(`q${MAX_RECENT_SEARCHES + 2}`);
  });

  it("forgets one and clears them all", async () => {
    await act(async () => api.remember("beach"));
    await act(async () => api.remember("Lisbon"));
    await act(async () => api.forget("beach"));
    expect(stored()).toEqual(["Lisbon"]);

    await act(async () => api.clear());
    expect(stored()).toEqual([]);
  });

  it("survives a corrupt stored value by starting empty", async () => {
    localStorage.setItem(STORAGE_KEYS.recentSearches, "not json");
    await act(async () => root.render(<Probe />));
    expect(api.searches).toEqual([]);
  });
});
