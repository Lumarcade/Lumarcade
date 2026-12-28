import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { ApiClientProvider, Media, type PigPhoto } from "@librephotos/api-client";
import { makeMockClient } from "@/test/test-utils";
import { useReelsQueue, type ReelsBatchFetcher } from "./useReelsQueue";

function makeVideo(id: string): PigPhoto {
  return {
    id,
    image_hash: `hash-${id}`,
    aspectRatio: 0.56,
    type: Media.VIDEO,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ApiClientProvider client={makeMockClient(async () => new Response("[]"))}>
      {children}
    </ApiClientProvider>
  );
}

describe("useReelsQueue", () => {
  it("loads initial batch, prefetches near end, and wraps around when exhausted", async () => {
    let round = 0;
    const fetcher = jest.fn<ReturnType<ReelsBatchFetcher>, Parameters<ReelsBatchFetcher>>(async ({ exclude }) => {
      round += 1;
      if (round === 1) {
        expect(exclude).toEqual([]);
        return [makeVideo("v1"), makeVideo("v2"), makeVideo("v3"), makeVideo("v4")];
      }
      if (round === 2) {
        expect(exclude).toEqual(["v1", "v2", "v3", "v4"]);
        return [];
      }
      // Wrapped round with empty exclude
      return [makeVideo("v1")];
    });

    const { result, rerender } = renderHook(
      ({ activeIndex }: { activeIndex: number }) => useReelsQueue("all", activeIndex, true, fetcher),
      { initialProps: { activeIndex: 0 }, wrapper }
    );

    await waitFor(() => expect(result.current.items.length).toBe(4));
    expect(result.current.isInitialLoading).toBe(false);

    // Trigger prefetch at index 1 (remaining = 4 - 1 - 1 = 2 <= 2)
    rerender({ activeIndex: 1 });
    await waitFor(() => expect(result.current.items.length).toBe(5));

    act(() => {
      result.current.trimStart(2);
    });
    expect(result.current.items.length).toBe(3);

    const keyToRemove = result.current.items[0].key;
    act(() => {
      result.current.removeItem(keyToRemove);
    });
    expect(result.current.items.length).toBe(2);
  });

  it("handles empty library cleanly", async () => {
    const fetcher: ReelsBatchFetcher = async () => [];
    const { result } = renderHook(() => useReelsQueue("portrait", 0, true, fetcher), { wrapper });
    await waitFor(() => expect(result.current.isInitialLoading).toBe(false));
    expect(result.current.items).toEqual([]);
  });
});
