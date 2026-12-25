import { describe, expect, it } from "vitest";
import { activePinnedLink, DEFAULT_PINNED_IDS, PINNABLE_DESTINATIONS } from "./pinnedDestinations";

describe("pinnedDestinations", () => {
  it("makes every non-Photos/Trash entry customizable without duplicates", () => {
    const ids = PINNABLE_DESTINATIONS.map(entry => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(["videos", "reels", "albums", "roam", "sharing", "vault", "favorites", "memories"])
    );
    expect(DEFAULT_PINNED_IDS).toEqual(["sharing", "vault"]);
  });

  it("prefers the more specific pinned path over /album", () => {
    const both = PINNABLE_DESTINATIONS.filter(entry => entry.id === "albums" || entry.id === "people");
    expect(activePinnedLink(both, "/album/persons")).toBe("/album/persons");
    expect(activePinnedLink(both, "/album/user/3")).toBe("/album");
  });
});
