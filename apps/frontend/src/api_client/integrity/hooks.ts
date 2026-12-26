import { endpoints, integrityKeys } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api";

/** The library's integrity report (1.6.0.41): counts of what is missing, and the first photos. */
export const useIntegrityReportQuery = () =>
  useQuery({
    queryKey: integrityKeys.report(),
    queryFn: () => endpoints.fetchIntegrityReport(apiClient),
    staleTime: 60_000,
  });

export const useVideoDatePreview = (enabled: boolean) =>
  useQuery({ queryKey: integrityKeys.videoDate(), queryFn: () => endpoints.fetchVideoDatePreview(apiClient), enabled });
export const useRepairVideoDates = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.repairVideoDates(apiClient),
    onSuccess: () => client.invalidateQueries(),
  });
};
export const useOcrDrawer = (kind: string, term: string, page: number, enabled: boolean) =>
  useQuery({
    queryKey: integrityKeys.ocrDrawer(kind, term, page),
    queryFn: () => endpoints.fetchOcrDrawer(apiClient, kind, term, page),
    enabled,
  });

export const useSimilarImages = (hash: string, enabled: boolean) =>
  useQuery({
    queryKey: integrityKeys.similar(hash),
    queryFn: () => endpoints.fetchSimilarImages(apiClient, hash),
    enabled,
    staleTime: 0,
  });

export type EventRecap = Awaited<ReturnType<typeof endpoints.fetchEventRecaps>>[number];
export const useEventRecaps = () =>
  useQuery({
    queryKey: integrityKeys.recaps(),
    queryFn: () => endpoints.fetchEventRecaps(apiClient),
    retry: false,
  });

export const createStory = (source: object) => endpoints.createStory(apiClient, source);

export const fetchCleanupPool = (pool: string) => endpoints.fetchCleanupPool(apiClient, pool);

export const drawBlindBox = (restart = false) => endpoints.drawBlindBox(apiClient, restart);

export const fetchYearCompare = (mode: "auto" | "date" | "person" | "place" = "auto", exclude: string[] = []) =>
  endpoints.fetchYearCompare(apiClient, mode, exclude);
