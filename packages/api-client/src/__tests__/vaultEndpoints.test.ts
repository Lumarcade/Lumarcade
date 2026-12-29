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
