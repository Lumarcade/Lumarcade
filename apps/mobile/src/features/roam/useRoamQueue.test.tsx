import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { ApiClientProvider, Media, type PigPhoto } from "@librephotos/api-client";
import { jsonResponse, makeMockClient } from "@/test/test-utils";
import { ROAM_KEEP_BEHIND, ROAM_MAX_WINDOW, trimRoamQueue, useRoamQueue } from "./useRoamQueue";

function makePhoto(idx: number): PigPhoto {
  return {
    id: `r-${idx}`,
    image_hash: `r-${idx}`,
    aspectRatio: 1.33,
    type: Media.IMAGE,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    date: "2025-01-01T00:00:00Z",
    location: `Place ${idx}`,
  };
}

function makeWrapper() {
  const client = makeMockClient(async () => jsonResponse({}, 404));
  return function Wrapper({ children }: { children: ReactNode }) {
    return <ApiClientProvider client={client}>{children}</ApiClientProvider>;
  };
}

describe("trimRoamQueue", () => {
  it("does not trim while within ROAM_MAX_WINDOW", () => {
    const items = Array.from({ length: ROAM_MAX_WINDOW }, (_, i) => makePhoto(i));
    const res = trimRoamQueue(items, 15);
    expect(res.items).toHaveLength(ROAM_MAX_WINDOW);
    expect(res.index).toBe(15);
  });

  it("drops oldest head items while keeping ROAM_KEEP_BEHIND behind current index", () => {
    const items = Array.from({ length: ROAM_MAX_WINDOW + 10 }, (_, i) => makePhoto(i));
    const active = 25;
    const currentId = items[active].id;
    const res = trimRoamQueue(items, active);
    expect(res.items).toHaveLength(ROAM_MAX_WINDOW);
    expect(res.items[res.index]?.id).toBe(currentId);
    expect(res.index).toBeGreaterThanOrEqual(ROAM_KEEP_BEHIND);
  });
});

describe("useRoamQueue (bounded queue window)", () => {
  it("keeps queue length bounded across 80+ next transitions without jumping or going out of bounds", async () => {
    let seq = 0;
    const seenExcludeLengths: number[] = [];
    const customFetcher = jest.fn(async (exclude: readonly string[]) => {
      seenExcludeLengths.push(exclude.length);
      const batch: PigPhoto[] = [];
      for (let i = 0; i < 5; i += 1) {
        batch.push(makePhoto(seq));
        seq += 1;
      }
      return batch;
    });

    const { result } = renderHook(() => useRoamQueue(true, customFetcher), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.current?.id).toBe("r-0"));

    const visitedIds: string[] = [result.current.current?.id ?? ""];
    for (let step = 1; step <= 85; step += 1) {
      act(() => {
        result.current.next();
      });
      await waitFor(() => {
        expect(result.current.current?.id).toBe(`r-${step}`);
      });
      visitedIds.push(result.current.current?.id ?? "");
      expect(result.current.total).toBeLessThanOrEqual(ROAM_MAX_WINDOW);
      expect(result.current.index).toBeGreaterThanOrEqual(0);
      expect(result.current.index).toBeLessThan(result.current.total);
    }

    // Current index still points to the last item and prev() steps back cleanly
    expect(visitedIds[visitedIds.length - 1]).toBe("r-85");
    expect(result.current.total).toBeLessThanOrEqual(ROAM_MAX_WINDOW);
    act(() => {
      result.current.prev();
    });
    expect(result.current.current?.id).toBe("r-84");

    // Exclude history stays capped at 200
    expect(Math.max(...seenExcludeLengths)).toBeLessThanOrEqual(200);
  });
});
