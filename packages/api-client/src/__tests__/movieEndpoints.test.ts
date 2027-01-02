import { describe, expect, it } from "vitest";
import * as endpoints from "../endpoints";
import { defined } from "./defined";
import { fakeServer } from "./harness";

const API = "https://demo.example.com/api";

const sampleMovie = {
  id: 1,
  title: "Interstellar",
  rel_dir: "Sci-Fi",
  file_name: "Interstellar.mp4",
  duration_sec: 10000,
  width: 1920,
  height: 1080,
  file_size: 1024 * 1024,
  has_poster: true,
  subtitles: [{ index: 0, label: "English", ext: ".srt" }],
  tmdb_id: 157336,
  overview: "Space expedition.",
  rating: 8.6,
  release_year: 2014,
  genres: ["Sci-Fi"],
  position_sec: 120,
  last_watched_at: "2027-01-01T00:00:00Z",
};

describe("movie endpoints", () => {
  it("supports backward-compatible fetchMovies without pagination fields", async () => {
    const { client, requests } = fakeServer({
      items: [sampleMovie],
      continue_watching: [sampleMovie],
      folders: ["Sci-Fi"],
      years: [2014],
      genres: ["Sci-Fi"],
      total: 1,
    });

    const res = await endpoints.fetchMovies(client);

    expect(defined(requests[0]).url).toBe(`${API}/windows/movies/`);
    expect(res.total).toBe(1);
    expect(res.page).toBeUndefined();
    expect(res.page_size).toBeUndefined();
    expect(res.has_more).toBeUndefined();
  });

  it("forwards page and page_size and parses pagination metadata", async () => {
    const { client, requests } = fakeServer({
      items: [sampleMovie],
      continue_watching: [],
      folders: ["Sci-Fi"],
      years: [2014],
      genres: ["Sci-Fi"],
      total: 120,
      page: 2,
      page_size: 48,
      has_more: true,
    });

    const res = await endpoints.fetchMovies(client, {
      q: "star",
      folder: "Sci-Fi",
      year: "2014",
      genre: "Sci-Fi",
      page: 2,
      page_size: 48,
    });

    const url = defined(requests[0]).url;
    expect(url).toContain(`${API}/windows/movies/?`);
    expect(url).toContain("q=star");
    expect(url).toContain("folder=Sci-Fi");
    expect(url).toContain("year=2014");
    expect(url).toContain("genre=Sci-Fi");
    expect(url).toContain("page=2");
    expect(url).toContain("page_size=48");
    expect(res.page).toBe(2);
    expect(res.page_size).toBe(48);
    expect(res.has_more).toBe(true);
  });

  it("parses incomplete scan warning fields and legacy scan responses", async () => {
    const { client: incompleteClient } = fakeServer({
      scanned: 10,
      added: 2,
      updated: 1,
      removed: 0,
      incomplete: true,
      skipped_prune: true,
      walk_error_count: 1,
      walk_errors: ["Permission denied: /movies/locked"],
    });
    const incompleteRes = await endpoints.scanMovieLibrary(incompleteClient);
    expect(incompleteRes.incomplete).toBe(true);
    expect(incompleteRes.skipped_prune).toBe(true);
    expect(incompleteRes.walk_error_count).toBe(1);
    expect(incompleteRes.walk_errors).toEqual(["Permission denied: /movies/locked"]);

    const { client: legacyClient } = fakeServer({
      scanned: 10,
      added: 2,
      updated: 1,
      removed: 0,
    });
    const legacyRes = await endpoints.scanMovieLibrary(legacyClient);
    expect(legacyRes.incomplete).toBeUndefined();
    expect(legacyRes.skipped_prune).toBeUndefined();
  });
});
