import { endpoints, movieKeys, type MovieConfigPatch } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isPrivateDoor } from "../../util/privateDoor";
import { apiClient } from "../api";

export function useMovieConfigQuery() {
  return useQuery({
    queryKey: movieKeys.config(),
    queryFn: () => endpoints.fetchMovieConfig(apiClient),
    enabled: !isPrivateDoor(),
  });
}

export function useUpdateMovieConfigMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: MovieConfigPatch) => endpoints.updateMovieConfig(apiClient, patch),
    onSuccess: data => {
      queryClient.setQueryData(movieKeys.config(), data);
    },
  });
}

export function useScanMoviesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.scanMovieLibrary(apiClient),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: movieKeys.all });
    },
  });
}

export function useScrapeMoviesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (movieId?: number) => endpoints.scrapeMovieLibrary(apiClient, movieId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: movieKeys.all });
    },
  });
}

export function useMoviesQuery(
  params: { q?: string; folder?: string; year?: string; genre?: string; page?: number; page_size?: number } = {}
) {
  return useQuery({
    queryKey: movieKeys.list(params),
    queryFn: () => endpoints.fetchMovies(apiClient, params),
    enabled: !isPrivateDoor(),
  });
}

export function useMovieDetailQuery(movieId: number) {
  return useQuery({
    queryKey: movieKeys.detail(movieId),
    queryFn: () => endpoints.fetchMovieDetail(apiClient, movieId),
    enabled: !isPrivateDoor() && Number.isFinite(movieId) && movieId > 0,
  });
}

export function useUpdateMovieProgressMutation(movieId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { position_sec: number; duration_sec?: number }) =>
      endpoints.updateMovieProgress(apiClient, movieId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: movieKeys.all });
    },
  });
}

export function moviePosterUrl(movieId: number): string {
  return `/api/windows/movies/${movieId}/poster/`;
}

export function movieStreamUrl(movieId: number): string {
  return `/api/windows/movies/${movieId}/stream/`;
}

export function movieSubtitleUrl(movieId: number, subIndex: number): string {
  return `/api/windows/movies/${movieId}/subtitles/${subIndex}/`;
}
