import * as S from "../schemas";
import type { ApiClient } from "../transport/types";
import { buildQuery, parseResponse } from "../util/parse";

/** Read standalone movie library settings. */
export async function fetchMovieConfig(client: ApiClient): Promise<S.MovieConfig> {
  const res = await client.get<unknown>("/windows/movies/config/");
  return parseResponse(S.MovieConfig, res, "movie library config");
}

/** Update standalone movie library settings. */
export async function updateMovieConfig(
  client: ApiClient,
  patch: S.MovieConfigPatch,
): Promise<S.MovieConfig> {
  const res = await client.patch<unknown>("/windows/movies/config/", patch);
  return parseResponse(S.MovieConfig, res, "update movie library config");
}

/** Trigger recursive scan of the configured movie folder. */
export async function scanMovieLibrary(client: ApiClient): Promise<S.MovieScanResponse> {
  const res = await client.post<unknown>("/windows/movies/scan/", {});
  return parseResponse(S.MovieScanResponse, res, "scan movie library");
}

/** Trigger optional TMDB metadata scrape for one movie or the whole movie library. */
export async function scrapeMovieLibrary(
  client: ApiClient,
  movieId?: number,
): Promise<S.MovieScrapeResponse> {
  const payload = movieId !== undefined ? { movie_id: movieId } : {};
  const res = await client.post<unknown>("/windows/movies/scrape/", payload);
  return parseResponse(S.MovieScrapeResponse, res, "scrape movie library");
}

/** Fetch standalone movie library items, filters, and continue-watching list. */
export async function fetchMovies(
  client: ApiClient,
  params: {
    q?: string;
    folder?: string;
    year?: string;
    genre?: string;
    continue_watching?: boolean;
    page?: number;
    page_size?: number;
  } = {},
): Promise<S.MovieListResponse> {
  const query = buildQuery(params);
  const res = await client.get<unknown>(`/windows/movies/${query}`);
  return parseResponse(S.MovieListResponse, res, "movie library list");
}

/** Fetch details of a single standalone movie item. */
export async function fetchMovieDetail(
  client: ApiClient,
  movieId: number,
): Promise<S.MovieItem> {
  const res = await client.get<unknown>(`/windows/movies/${movieId}/`);
  return parseResponse(S.MovieItem, res, "movie detail");
}

/** Update playback progress for a movie item. */
export async function updateMovieProgress(
  client: ApiClient,
  movieId: number,
  payload: { position_sec: number; duration_sec?: number },
): Promise<S.MovieProgressResponse> {
  const res = await client.post<unknown>(`/windows/movies/${movieId}/progress/`, payload);
  return parseResponse(S.MovieProgressResponse, res, "update movie progress");
}
