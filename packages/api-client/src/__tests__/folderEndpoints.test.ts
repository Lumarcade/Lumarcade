/**
 * The directory tree endpoints (issue #2347): the server's folders for the scan directory picker
 * and the user's Nextcloud folders, against what api/views/user.py RootPathTreeView and
 * nextcloud/views.py ListDir answered in a test run.
 */
import { describe, expect, it } from "vitest";
import * as endpoints from "../endpoints";
import { defined } from "./defined";
import { fakeServer } from "./harness";

const API = "https://demo.example.com/api";

const tree = [
  {
    title: "photos",
    absolute_path: "/data/photos",
    children: [
      {
        title: "2023",
        absolute_path: "/data/photos/2023",
        children: [
          {
            title: "january",
            absolute_path: "/data/photos/2023/january",
            children: [],
          },
        ],
      },
      { title: "2024", absolute_path: "/data/photos/2024", children: [] },
    ],
  },
];

describe("directory trees", () => {
  it("reads a nested tree", async () => {
    const { client } = fakeServer(tree);
    const folders = await endpoints.fetchDirTree(client, "/data/photos");
    expect(
      defined(defined(defined(folders[0]).children[0]).children[0]).title,
    ).toBe("january");
  });

  it("always sends the path, blank for the data root", async () => {
    const { client, requests } = fakeServer([]);
    await endpoints.fetchDirTree(client, "");
    expect(defined(requests[0]).url).toBe(`${API}/dirtree/?path=`);
  });

  it("encodes a folder name that would cut the query short", async () => {
    const { client, requests } = fakeServer([]);
    await endpoints.fetchDirTree(client, "/data/a&b #1+");
    expect(defined(requests[0]).url).toBe(
      `${API}/dirtree/?path=%2Fdata%2Fa%26b%20%231%2B`,
    );
  });

  it("reads what the folders at the top are, opened down to a folder", async () => {
    const drive = {
      title: "Fotos (E:)",
      absolute_path: "E:\\",
      children: [],
      kind: "drive",
    };
    const { client, requests } = fakeServer([drive]);
    const tops = await endpoints.fetchDirTreeOpenedTo(
      client,
      "E:\\1998 & 1999",
    );
    expect(defined(requests[0]).url).toBe(
      `${API}/dirtree/?open=E%3A%5C1998%20%26%201999`,
    );
    expect(tops).toEqual([drive]);
  });

  it("makes a folder and reads its parent listed again (#2035)", async () => {
    const parent = {
      title: "photos",
      absolute_path: "/data/photos",
      children: [],
    };
    const { client, requests } = fakeServer({
      absolute_path: "/data/photos/sam",
      parent,
    });
    const created = await endpoints.createFolder(client, "/data/photos", "sam");
    expect(defined(requests[0])).toMatchObject({
      url: `${API}/dirtree/folders/`,
      method: "POST",
      body: { parent_path: "/data/photos", name: "sam" },
    });
    expect(created).toEqual({ absolute_path: "/data/photos/sam", parent });
  });

  it("lists the top of the user's Nextcloud", async () => {
    const { client, requests } = fakeServer([
      { title: "Photos", absolute_path: "/Photos", children: [] },
    ]);
    const folders = await endpoints.fetchNextcloudDirs(client);
    expect(defined(requests[0]).url).toBe(`${API}/nextcloud/listdir/?fpath=/`);
    expect(folders).toEqual([
      { title: "Photos", absolute_path: "/Photos", children: [] },
    ]);
  });

  it("fetches pending folder items with encoded folder path", async () => {
    const payload = {
      folder: "/data/photos/2026",
      items: [
        {
          id: "pending-abc123",
          name: "IMG_0001.jpg",
          path: "/data/photos/2026/IMG_0001.jpg",
          kind: "image",
          size: 2048,
          mtime: "2026-12-29T00:00:00+00:00",
          is_writing: false,
        },
      ],
      total: 350,
      truncated: true,
    };
    const { client, requests } = fakeServer(payload);
    const res = await endpoints.fetchPendingFolderItems(
      client,
      "/data/photos/2026",
    );
    expect(defined(requests[0]).url).toBe(
      `${API}/windows/folders/pending/?path=%2Fdata%2Fphotos%2F2026`,
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.id).toBe("pending-abc123");
    expect(res.total).toBe(350);
    expect(res.truncated).toBe(true);
  });

  it("reads, updates, and triggers backfill for ingest mode", async () => {
    const status = {
      fast_ingest_only: true,
      fast_ingest_probe_hdr: true,
      ai_enrich_schedule_enabled: false,
      ai_enrich_schedule_hour: 3,
      last_auto_backfill_date: "",
      can_edit: true,
      pending: {
        tags: 2,
        clip: 2,
        faces: 1,
        ocr: 0,
        geolocation: 0,
        bursts: 0,
        video_probe: 1,
        total: 3,
      },
    };
    const { client: getClient } = fakeServer(status);
    expect((await endpoints.fetchIngestMode(getClient)).pending.total).toBe(3);

    const { client: patchClient, requests: patchReqs } = fakeServer(status);
    await endpoints.updateIngestMode(patchClient, {
      fast_ingest_only: true,
      ai_enrich_schedule_hour: 4,
    });
    expect(defined(patchReqs[0])).toMatchObject({
      url: `${API}/windows/ingest-mode/`,
      method: "PATCH",
      body: { fast_ingest_only: true, ai_enrich_schedule_hour: 4 },
    });

    const { client: postClient, requests: postReqs } = fakeServer({
      queued: ["tags", "clip"],
      skipped: [],
      job_ids: ["job-1", "job-2"],
      total_queued: 2,
    });
    const backfill = await endpoints.triggerIngestBackfill(postClient);
    expect(defined(postReqs[0])).toMatchObject({
      url: `${API}/windows/ingest-mode/backfill/`,
      method: "POST",
    });
    expect(backfill.total_queued).toBe(2);
  });

  it("encodes &, #, +, spaces, and CJK in folder explorer queries and toggles include_empty", async () => {
    const specialPath = "X:\\1photo&video\\旅行 #1+";
    const emptySubfolders = {
      count: 0,
      next: null,
      previous: null,
      results: [],
      page: 1,
      page_size: 100,
      num_pages: 1,
      current_path: specialPath,
      parent_path: "X:\\1photo&video",
      library_roots: ["X:\\"],
    };

    const { client: subClient, requests: subReqs } = fakeServer(emptySubfolders);
    await endpoints.fetchFolderSubfolders(subClient, { path: specialPath });
    await endpoints.fetchFolderSubfolders(subClient, { path: specialPath, includeEmpty: true });
    expect(defined(subReqs[0]).url).toBe(
      `${API}/folders/subfolders/?path=X%3A%5C1photo%26video%5C%E6%97%85%E8%A1%8C+%231%2B`,
    );
    expect(defined(subReqs[0]).url).not.toContain("include_empty");
    expect(defined(subReqs[1]).url).toBe(
      `${API}/folders/subfolders/?path=X%3A%5C1photo%26video%5C%E6%97%85%E8%A1%8C+%231%2B&include_empty=1`,
    );

    const { client: allClient, requests: allReqs } = fakeServer(emptySubfolders);
    await endpoints.fetchAllFolderSubfolders(allClient, { path: specialPath, includeEmpty: true });
    expect(defined(allReqs[0]).url).toBe(
      `${API}/folders/subfolders/?path=X%3A%5C1photo%26video%5C%E6%97%85%E8%A1%8C+%231%2B&include_empty=1`,
    );

    const { client: daysClient, requests: daysReqs } = fakeServer({ results: [] });
    await endpoints.fetchDayList(daysClient, { folder: specialPath, direct_only: true });
    expect(defined(daysReqs[0]).url).toBe(
      `${API}/days/?folder=X%3A%5C1photo%26video%5C%E6%97%85%E8%A1%8C+%231%2B&direct_only=true`,
    );
  });
});
