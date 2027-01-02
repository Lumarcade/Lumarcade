import { act, render, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NO_TIMELINE_FILTER, timelinePage, type TimelineFilter } from "@librephotos/local-db";
import { createTestDb, remotePhoto, seedRemotePhotos, type TestDb } from "@librephotos/local-db/testing";
import { sql } from "drizzle-orm";
import { DbProvider, type DbChangeSubscribe } from "@/db/provider";
import { settleDb } from "@/test/test-utils";
import {
  REFRESH_PREFIX_PAGES,
  REFRESH_THROTTLE_MS,
  TIMELINE_PAGE,
  useMirrorTimeline,
} from "./useMirrorTimeline";

const mockTimelinePage = jest.fn<
  ReturnType<typeof timelinePage>,
  Parameters<typeof timelinePage>
>();

jest.mock("@librephotos/local-db", () => {
  const actual = jest.requireActual<typeof import("@librephotos/local-db")>("@librephotos/local-db");
  return {
    ...actual,
    timelinePage: (
      db: Parameters<typeof actual.timelinePage>[0],
      opts: Parameters<typeof actual.timelinePage>[1]
    ) => {
      void mockTimelinePage(db, opts);
      return actual.timelinePage(db, opts);
    },
  };
});

const timelinePageMock = mockTimelinePage;

type HookApi = ReturnType<typeof useMirrorTimeline>;

function makeSeedPhotos(count: number, opts?: { videoEvery?: number }) {
  const baseTs = Date.UTC(2025, 0, 1, 12, 0, 0);
  return Array.from({ length: count }, (_, idx) => {
    const num = count - idx; // newest first when ordered DESC
    const ts = baseTs + num * 60_000;
    const isVideo = opts?.videoEvery ? num % opts.videoEvery === 0 : false;
    return remotePhoto({
      id: `p-${String(num).padStart(4, "0")}`,
      imageHash: `h-${String(num).padStart(4, "0")}`,
      timestamp: ts,
      bucketDay: "2025-01-01",
      type: isVideo ? "video" : "image",
    });
  });
}

function createHarness(db: TestDb["db"]) {
  let listener: ((tableName?: string) => void) | null = null;
  const subscribe: DbChangeSubscribe = (cb) => {
    listener = cb;
    return () => {
      if (listener === cb) listener = null;
    };
  };
  const emitChange = (tableName = "remote_photo") => {
    listener?.(tableName);
  };

  let latest: HookApi | null = null;
  function Probe({ filter }: { filter: TimelineFilter }) {
    latest = useMirrorTimeline(filter);
    return null;
  }

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <DbProvider db={db} subscribe={subscribe}>
        <Probe filter={NO_TIMELINE_FILTER} />
      </DbProvider>
    </QueryClientProvider>
  );

  const rerenderFilter = (filter: TimelineFilter) => {
    view.rerender(
      <QueryClientProvider client={queryClient}>
        <DbProvider db={db} subscribe={subscribe}>
          <Probe filter={filter} />
        </DbProvider>
      </QueryClientProvider>
    );
  };

  return {
    get current(): HookApi {
      if (!latest) throw new Error("hook not mounted");
      return latest;
    },
    emitChange,
    rerenderFilter,
    unmount: view.unmount,
  };
}

describe("useMirrorTimeline (cursor pagination & throttled refresh)", () => {
  let t: TestDb;

  beforeEach(() => {
    t = createTestDb();
    timelinePageMock.mockClear();
  });

  afterEach(() => {
    t.close();
  });

  it("uses fixed 120-row cursor segments on loadMore with exact order and no duplicates", async () => {
    const total = TIMELINE_PAGE * 2 + 30; // 270 items -> 3 pages (120, 120, 30)
    await seedRemotePhotos(t.db, makeSeedPhotos(total));

    const harness = createHarness(t.db);
    await waitFor(() => expect(harness.current.loading).toBe(false));
    expect(harness.current.items).toHaveLength(TIMELINE_PAGE);
    expect(timelinePageMock).toHaveBeenCalledTimes(1);
    expect(timelinePageMock.mock.calls[0][1].limit).toBe(TIMELINE_PAGE);
    expect(timelinePageMock.mock.calls[0][1].cursor).toBeNull();

    act(() => harness.current.loadMore());
    await waitFor(() => expect(harness.current.items).toHaveLength(TIMELINE_PAGE * 2));
    expect(timelinePageMock).toHaveBeenCalledTimes(2);
    expect(timelinePageMock.mock.calls[1][1].limit).toBe(TIMELINE_PAGE);
    expect(timelinePageMock.mock.calls[1][1].cursor).toEqual(
      expect.objectContaining({ sortId: "p-0151" })
    );

    act(() => harness.current.loadMore());
    await waitFor(() => expect(harness.current.items).toHaveLength(total));
    expect(timelinePageMock).toHaveBeenCalledTimes(3);
    expect(timelinePageMock.mock.calls[2][1].limit).toBe(TIMELINE_PAGE);
    expect(timelinePageMock.mock.calls[2][1].cursor).toEqual(
      expect.objectContaining({ sortId: "p-0031" })
    );

    const keys = harness.current.items.map((item) => item.key);
    expect(new Set(keys).size).toBe(total);
    expect(keys[0]).toBe("p-0270");
    expect(keys[total - 1]).toBe("p-0001");

    // Further loadMore after reaching end does not re-query dated pages
    act(() => harness.current.loadMore());
    await settleDb();
    expect(timelinePageMock).toHaveBeenCalledTimes(3);
    harness.unmount();
  });

  it("resets cursor to null and reloads from top when filter changes", async () => {
    await seedRemotePhotos(t.db, makeSeedPhotos(TIMELINE_PAGE + 20, { videoEvery: 4 }));

    const harness = createHarness(t.db);
    await waitFor(() => expect(harness.current.loading).toBe(false));
    expect(harness.current.items).toHaveLength(TIMELINE_PAGE);

    act(() => harness.current.loadMore());
    await waitFor(() => expect(harness.current.items).toHaveLength(TIMELINE_PAGE + 20));

    const callsBeforeFilter = timelinePageMock.mock.calls.length;
    harness.rerenderFilter({ ...NO_TIMELINE_FILTER, media: "videos" });

    await waitFor(() => {
      expect(harness.current.loading).toBe(false);
      expect(harness.current.items.length).toBe(35);
      expect(harness.current.items.every((item) => item.type === "video")).toBe(true);
    });

    const filterCall = timelinePageMock.mock.calls[callsBeforeFilter];
    expect(filterCall[1].cursor).toBeNull();
    expect(filterCall[1].limit).toBe(TIMELINE_PAGE);
    expect(filterCall[1].filter?.media).toBe("videos");
    harness.unmount();
  });

  it("throttles burst SQLite notifications into a bounded prefix refresh and reflects deletions", async () => {
    const total = TIMELINE_PAGE * 3 + 10; // 370 items
    await seedRemotePhotos(t.db, makeSeedPhotos(total));

    const harness = createHarness(t.db);
    await waitFor(() => expect(harness.current.loading).toBe(false));
    act(() => harness.current.loadMore());
    await waitFor(() => expect(harness.current.items).toHaveLength(TIMELINE_PAGE * 2));
    act(() => harness.current.loadMore());
    await waitFor(() => expect(harness.current.items).toHaveLength(TIMELINE_PAGE * 3));

    timelinePageMock.mockClear();

    // Delete newest photo directly in SQLite and emit a burst of notifications
    await t.db.run(sql`DELETE FROM remote_photo WHERE id = ${"p-0370"}`);
    for (let i = 0; i < 8; i += 1) {
      act(() => harness.emitChange("remote_photo"));
    }

    await waitFor(() => expect(harness.current.items[0]?.key).toBe("p-0369"));
    // Refresh only reads at most REFRESH_PREFIX_PAGES (2) pages, preserving the loaded tail
    expect(harness.current.items.length).toBeGreaterThan(TIMELINE_PAGE * 2);
    expect(timelinePageMock.mock.calls.length).toBeLessThanOrEqual(REFRESH_PREFIX_PAGES);

    // Wait past throttle window to let any trailing refresh finish cleanly
    await new Promise((resolve) => setTimeout(resolve, REFRESH_THROTTLE_MS + 180));
    await settleDb();
    expect(harness.current.items[0]?.key).toBe("p-0369");
    expect(harness.current.items.length).toBe(TIMELINE_PAGE * 3 - 1);
    expect(timelinePageMock.mock.calls.every((call) => call[1].limit === TIMELINE_PAGE)).toBe(true);
    harness.unmount();
  });
});
