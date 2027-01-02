/**
 * The private space's list endpoints (1.6.0.30): each follows the server's
 * `next`, and the grant header goes with every page, not only the first.
 *
 * The vault is read with `X-Vault-Token` and no cookies, so a page request
 * without it would come back 403 and the list would stop at page one.
 */
import { describe, expect, it, vi } from "vitest";
import * as endpoints from "../endpoints";
import { createApiClient } from "../transport";
import { defined } from "./defined";

const API = "https://demo.example.com/api";
const GRANT = "grant-1";
const FUTURE_JWT =
  "eyJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify({ exp: 9999999999, user_id: 1 })).toString("base64url") + ".sig";

function item(id: number) {
  return {
    id,
    album_id: 1,
    name: `file-${id}.jpg`,
    media_type: "photo",
    size: 1024,
    created_at: "2026-11-01T10:00:00Z",
    has_thumb: true,
    thumb_url: `/api/vault/items/${id}/thumb/?sig=thumb-${id}`,
    file_url: `/api/vault/items/${id}/file/?sig=file-${id}`,
  };
}

function page(rows: unknown[], next: string | null) {
  return { count: rows.length, next, previous: null, results: rows, page: 1, page_size: 200, num_pages: 1 };
}

/**
 * A server whose pages are given by URL, recording each request's URL and
 * `X-Vault-Token` (the shared harness does not record headers, and comparing
 * a request object that carries one would break its other users).
 */
function pagedServer(pages: Record<string, unknown>) {
  const sent: { url: string; token: string | null }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      url: String(input),
      token: new Headers(init?.headers).get("x-vault-token"),
    });
    const body = pages[String(input)] ?? page([], null);
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  const client = createApiClient({
    baseUrl: "https://demo.example.com",
    tokens: {
      getAccessToken: () => FUTURE_JWT,
      getRefreshToken: () => "r",
      setAccessToken: () => {},
      clearTokens: () => {},
    },
    fetch: fetchMock,
  });
  return { client, sent };
}

describe("vault list endpoints", () => {
  it("reads every page of the All view, with the grant on each", async () => {
    const first = `${API}/vault/items/?page_size=200`;
    const second = `${API}/vault/items/?page_size=200&page=2`;
    const { client, sent } = pagedServer({
      [first]: page([item(1), item(2)], second),
      [second]: page([item(3)], null),
    });

    const items = await endpoints.fetchVaultItems(client, GRANT);

    expect(items.map(row => row.id)).toEqual([1, 2, 3]);
    expect(sent).toEqual([
      { url: first, token: GRANT },
      { url: second, token: GRANT },
    ]);
  });

  it("reads every page of one album's items", async () => {
    const first = `${API}/vault/albums/4/items/?page_size=200`;
    const second = `${API}/vault/albums/4/items/?page_size=200&page=2`;
    const { client, sent } = pagedServer({
      [first]: page([item(5)], second),
      [second]: page([item(6)], null),
    });

    const items = await endpoints.fetchVaultAlbumItems(client, 4, GRANT);

    expect(items.map(row => row.id)).toEqual([5, 6]);
    expect(defined(sent[1]).token).toBe(GRANT);
  });

  it("reads every page of the album list", async () => {
    const first = `${API}/vault/albums/?page_size=200`;
    const second = `${API}/vault/albums/?page_size=200&page=2`;
    const album = (id: number) => ({ id, title: `album ${id}`, item_count: 1, created_at: "2026-11-01T10:00:00Z" });
    const { client, sent } = pagedServer({
      [first]: page([album(1)], second),
      [second]: page([album(2)], null),
    });

    const albums = await endpoints.fetchVaultAlbums(client, GRANT);

    expect(albums.map(row => row.id)).toEqual([1, 2]);
    expect(defined(sent[1]).token).toBe(GRANT);
  });
});

describe("vault roam", () => {
  it("draws a batch with the album, the skipped ids, the kind and the grant", async () => {
    const rows = [item(2)];
    const sent: { url: string; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        token: new Headers(init?.headers).get("x-vault-token"),
      });
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const drawn = await endpoints.fetchVaultRoam(client, GRANT, {
      albumId: 4,
      count: 3,
      videosOnly: true,
      exclude: [1, 2],
    });

    expect(drawn.map(row => row.id)).toEqual([2]);
    const request = defined(sent[0]);
    expect(request.url).toContain("/vault/roam/?");
    expect(request.url).toContain("album_id=4");
    expect(request.url).toContain("count=3");
    expect(request.url).toContain("videos_only=true");
    expect(request.url).toContain("exclude=1&exclude=2");
    expect(request.token).toBe(GRANT);
  });
});

describe("vault unlock, names, pull, and lock", () => {
  it("unlocks with passphrase or gesture", async () => {
    const sent: { url: string; body: unknown }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(
        JSON.stringify({ token: GRANT, expires_at: "2026-12-30T03:00:00Z", unlocked: true }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const passRes = await endpoints.unlockVault(client, { passphrase: "secret-passphrase" });
    const gestureRes = await endpoints.unlockVault(client, { gesture: [0, 1, 2, 5] });

    expect(passRes.token).toBe(GRANT);
    expect(gestureRes.token).toBe(GRANT);
    expect(sent).toEqual([
      { url: `${API}/vault/unlock/`, body: { passphrase: "secret-passphrase" } },
      { url: `${API}/vault/unlock/`, body: { gesture: [0, 1, 2, 5] } },
    ]);
  });

  it("fetches pure-text vault names with query and X-Vault-Token", async () => {
    const sent: { url: string; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        token: new Headers(init?.headers).get("x-vault-token"),
      });
      return new Response(
        JSON.stringify({
          count: 1,
          results: [
            {
              id: 42,
              album_id: null,
              name: "secret_note.jpg",
              media_type: "photo",
              size: 2048,
              created_at: "2026-11-01T10:00:00Z",
              has_library_photo: false,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const res = await endpoints.fetchVaultNames(client, GRANT, { query: "secret" });
    const firstEntry = defined(res.results[0]);

    expect(res.count).toBe(1);
    expect(firstEntry).toEqual({
      id: 42,
      album_id: null,
      name: "secret_note.jpg",
      media_type: "photo",
      size: 2048,
      created_at: "2026-11-01T10:00:00Z",
      has_library_photo: false,
    });
    expect("thumb_url" in firstEntry).toBe(false);
    expect("file_url" in firstEntry).toBe(false);
    expect(sent).toEqual([{ url: `${API}/vault/names/?q=secret`, token: GRANT }]);
  });

  it("pulls a single item on demand with X-Vault-Token", async () => {
    const sent: { url: string; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        token: new Headers(init?.headers).get("x-vault-token"),
      });
      return new Response(
        JSON.stringify({
          id: 42,
          album_id: null,
          name: "secret_note.jpg",
          media_type: "photo",
          size: 2048,
          created_at: "2026-11-01T10:00:00Z",
          trashed_at: null,
          has_library_photo: false,
          has_thumb: false,
          thumb_url: null,
          file_url: "/api/vault/items/42/file/?sig=abc",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const pulled = await endpoints.pullVaultItem(client, 42, GRANT);

    expect(pulled.has_thumb).toBe(false);
    expect(pulled.thumb_url).toBeNull();
    expect(pulled.file_url).toBe("/api/vault/items/42/file/?sig=abc");
    expect(sent).toEqual([{ url: `${API}/vault/items/42/pull/`, token: GRANT }]);
  });

  it("locks vault with optional X-Vault-Token", async () => {
    const sent: { url: string; method: string | undefined; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        method: init?.method,
        token: new Headers(init?.headers).get("x-vault-token"),
      });
      return new Response(null, { status: 204 });
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    await endpoints.lockVault(client, GRANT);
    await endpoints.lockVault(client);

    expect(sent).toEqual([
      { url: `${API}/vault/lock/`, method: "POST", token: GRANT },
      { url: `${API}/vault/lock/`, method: "POST", token: null },
    ]);
  });

  it("passes albumId to fetchVaultNames and X-Vault-Token to status, thumbStatus, and trashedItems", async () => {
    const sent: { url: string; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      sent.push({
        url,
        token: new Headers(init?.headers).get("x-vault-token"),
      });
      if (url.includes("/vault/status/")) {
        return new Response(
          JSON.stringify({
            has_passphrase: true,
            unlocked: true,
            expires_at: "2026-12-30T03:00:00Z",
            has_gesture: false,
            gesture_enabled: false,
            default_unlock_method: "passphrase",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("/vault/thumbs/status/")) {
        return new Response(JSON.stringify({ pending: 2 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/vault/names/")) {
        return new Response(JSON.stringify({ count: 0, results: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(page([item(9)], null)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const status = await endpoints.fetchVaultStatus(client, GRANT);
    const thumbs = await endpoints.fetchVaultThumbStatus(client, GRANT);
    const names = await endpoints.fetchVaultNames(client, GRANT, { query: "trip", albumId: 7 });
    const trashed = await endpoints.fetchVaultTrashedItems(client, GRANT);

    expect(status.unlocked).toBe(true);
    expect(thumbs.pending).toBe(2);
    expect(names.count).toBe(0);
    expect(trashed.map(row => row.id)).toEqual([9]);
    expect(sent).toEqual([
      { url: `${API}/vault/status/`, token: GRANT },
      { url: `${API}/vault/thumbs/status/`, token: GRANT },
      { url: `${API}/vault/names/?q=trip&album_id=7`, token: GRANT },
      { url: `${API}/vault/items/?trashed=true&page_size=200`, token: GRANT },
    ]);
  });
});

describe("vault sandbox tools endpoints", () => {
  function sandboxClient(handler: (url: string, method: string, body: unknown, token: string | null) => Response) {
    const sent: { url: string; method: string; body: unknown; token: string | null }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
      const token = new Headers(init?.headers).get("x-vault-token");
      sent.push({ url, method, body, token });
      return handler(url, method, body, token);
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });
    return { client, sent };
  }

  it("appends media_type, sort, and order to vault item list calls", async () => {
    const { client, sent } = sandboxClient(() =>
      new Response(JSON.stringify(page([{ ...item(1), duration_seconds: 12.5 }], null)), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const items = await endpoints.fetchVaultItems(client, GRANT, {
      mediaType: "video",
      sort: "duration",
      order: "asc",
    });
    expect(items[0]?.duration_seconds).toBe(12.5);
    expect(sent[0]).toEqual({
      url: `${API}/vault/items/?page_size=200&media_type=video&sort=duration&order=asc`,
      method: "GET",
      body: null,
      token: GRANT,
    });
  });

  it("calls duplicates, watermark, ai-restore, ocr, and review endpoints with X-Vault-Token", async () => {
    const { client, sent } = sandboxClient(url => {
      if (url.endsWith("/vault/duplicates/resolve/")) {
        return new Response(JSON.stringify({ trashed: 1 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/vault/duplicates/")) {
        return new Response(
          JSON.stringify({
            groups: [
              {
                group_id: "exact:abc",
                match_type: "exact",
                recommended_keep_id: 1,
                items: [item(1), item(2)],
                total_size: 2048,
                reclaimable_size: 1024,
              },
            ],
            total_groups: 1,
            total_reclaimable_size: 1024,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/watermark-detect/")) {
        return new Response(
          JSON.stringify({ regions: [], image_width: 100, image_height: 100, lama_installed: false }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/watermark-remove/")) {
        return new Response(
          JSON.stringify({
            preview_data_url: "data:image/jpeg;base64,AA==",
            engine_used: "opencv_fast",
            lama_installed: false,
            fallback_reason: null,
            saved: true,
            new_item: item(3),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/ai-restore/comfyui/start/")) {
        return new Response(
          JSON.stringify({ ready: true, can_auto_start: true, managed_running: true }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/ai-restore/")) {
        return new Response(JSON.stringify({ job_id: "job-1" }), { status: 202, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/ai-restore/jobs/job-1/")) {
        return new Response(
          JSON.stringify({
            job_id: "job-1",
            item_id: 1,
            finished: true,
            failed: false,
            cancelled: false,
            progress_current: 5,
            progress_target: 5,
            progress_step: "Done",
            result: { restored_item_id: 9 },
            error: null,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/ocr/scan/")) {
        return new Response(JSON.stringify({ scanned: 1, errors: 0, remaining: 0, total_scanned: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/ocr/")) {
        return new Response(
          JSON.stringify({
            items: [{ item: item(1), snippet: "invoice 123", scanned_at: "2027-01-01T00:00:00Z" }],
            total: 1,
            scanned_count: 1,
            unscanned_count: 0,
            has_more: false,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/review/scan/")) {
        return new Response(
          JSON.stringify({ scanned: 1, errors: 0, remaining: 0, aigc_model_installed: false }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/review/action/")) {
        return new Response(JSON.stringify({ updated: 1, action: "confirm" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              item: item(1),
              aigc_score: 0.9,
              aigc_source: "c2pa",
              aigc_status: "pending",
              scanned_at: "2027-01-01T00:00:00Z",
            },
          ],
          total: 1,
          unscanned_count: 0,
          aigc_model_installed: false,
          has_more: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const dups = await endpoints.fetchVaultDuplicates(client, GRANT);
    expect(dups.total_groups).toBe(1);
    const resolved = await endpoints.resolveVaultDuplicates(client, GRANT, [1, 2], 1);
    expect(resolved.trashed).toBe(1);
    await endpoints.detectVaultItemWatermark(client, 1, GRANT);
    const removed = await endpoints.removeVaultItemWatermark(client, 1, GRANT, {
      mask_png_base64: "",
      regions: [{ x: 0, y: 0, w: 0.2, h: 0.2 }],
      mode: "auto",
      save: true,
    });
    expect(removed.new_item?.id).toBe(3);
    const comfy = await endpoints.startVaultComfyUI(client, GRANT);
    expect(comfy.ready).toBe(true);
    const started = await endpoints.startVaultItemAIRestore(client, 1, GRANT, { resolution: 512 });
    expect(started.job_id).toBe("job-1");
    const status = await endpoints.fetchVaultAIRestoreJobStatus(client, "job-1", GRANT);
    expect(status.result.restored_item_id).toBe(9);
    const ocr = await endpoints.fetchVaultOcr(client, GRANT, { query: "invoice" });
    expect(ocr.total).toBe(1);
    const ocrScan = await endpoints.scanVaultOcr(client, GRANT, { limit: 10 });
    expect(ocrScan.scanned).toBe(1);
    const rev = await endpoints.fetchVaultReview(client, GRANT, { status: "pending" });
    expect(rev.total).toBe(1);
    const revScan = await endpoints.scanVaultReview(client, GRANT, { limit: 10 });
    expect(revScan.scanned).toBe(1);
    const revAct = await endpoints.actionVaultReview(client, GRANT, [1], "confirm");
    expect(revAct.updated).toBe(1);

    expect(sent.every(req => req.token === GRANT)).toBe(true);
  });

  it("parses optional async scanning metadata from vault duplicates", async () => {
    const { client } = sandboxClient(() =>
      new Response(
        JSON.stringify({
          groups: [],
          total_groups: 0,
          total_reclaimable_size: 0,
          scanning: true,
          scanned_count: 120,
          total_candidates: 500,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const res = await endpoints.fetchVaultDuplicates(client, GRANT);
    expect(res.scanning).toBe(true);
    expect(res.scanned_count).toBe(120);
    expect(res.total_candidates).toBe(500);
  });
});

describe("single-page vault list endpoints", () => {
  it("fetches only the requested page without following next, forwarding params and X-Vault-Token", async () => {
    const sent: { url: string; token: string | null; hasSignal: boolean }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({
        url: String(input),
        token: new Headers(init?.headers).get("x-vault-token"),
        hasSignal: init?.signal !== undefined,
      });
      return new Response(
        JSON.stringify({
          count: 50,
          next: `${API}/vault/items/?page_size=2&page=2`,
          previous: null,
          results: [item(1), item(2)],
          page: 1,
          page_size: 2,
          num_pages: 25,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const controller = new AbortController();
    const allPage = await endpoints.fetchVaultItemsPage(client, GRANT, {
      page: 1,
      pageSize: 2,
      mediaType: "video",
      sort: "created_at",
      order: "desc",
      signal: controller.signal,
    });
    const albumPage = await endpoints.fetchVaultAlbumItemsPage(client, 7, GRANT, {
      page: 2,
      pageSize: 20,
      mediaType: "all",
    });
    const trashPage = await endpoints.fetchVaultTrashedItemsPage(client, GRANT, {
      page: 3,
      pageSize: 10,
    });

    expect(allPage.count).toBe(50);
    expect(allPage.next).toBe(`${API}/vault/items/?page_size=2&page=2`);
    expect(allPage.results.map(r => r.id)).toEqual([1, 2]);
    expect(albumPage.results.map(r => r.id)).toEqual([1, 2]);
    expect(trashPage.results.map(r => r.id)).toEqual([1, 2]);
    expect(sent).toEqual([
      {
        url: `${API}/vault/items/?page_size=2&page=1&media_type=video&sort=created_at&order=desc`,
        token: GRANT,
        hasSignal: true,
      },
      {
        url: `${API}/vault/albums/7/items/?page_size=20&page=2`,
        token: GRANT,
        hasSignal: false,
      },
      {
        url: `${API}/vault/items/?trashed=true&page_size=10&page=3`,
        token: GRANT,
        hasSignal: false,
      },
    ]);
  });

  it("rejects when the supplied AbortSignal is aborted", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      }
      return new Response(JSON.stringify(page([item(1)], null)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createApiClient({
      baseUrl: "https://demo.example.com",
      tokens: {
        getAccessToken: () => FUTURE_JWT,
        getRefreshToken: () => "r",
        setAccessToken: () => {},
        clearTokens: () => {},
      },
      fetch: fetchMock,
    });

    const controller = new AbortController();
    controller.abort();
    await expect(
      endpoints.fetchVaultItemsPage(client, GRANT, { signal: controller.signal })
    ).rejects.toThrow("aborted");
  });
});
