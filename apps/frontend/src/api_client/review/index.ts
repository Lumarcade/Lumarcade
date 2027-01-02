import {
  endpoints,
  photoGridKeys,
  reviewKeys,
  type AigcReviewAction,
  type AigcStatus,
  type NsfwReviewAction,
  type ReviewSettingsPatch,
} from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isPrivateDoor } from "../../util/privateDoor";
import { apiClient } from "../api";

export function useAigcReviewQuery(minScore: number, status: AigcStatus, page = 1, pageSize = 40) {
  return useQuery({
    queryKey: reviewKeys.aigcList(minScore, status, page, pageSize),
    queryFn: () => endpoints.fetchAigcReview(apiClient, { min_score: minScore, status, page, page_size: pageSize }),
    enabled: !isPrivateDoor(),
  });
}

export function useAigcReviewActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { image_hashes: string[]; action: AigcReviewAction }) =>
      endpoints.postAigcReviewAction(apiClient, payload),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: reviewKeys.aigc() });
      if (vars.action === "move_to_vault" || vars.action === "trash") {
        void queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      }
    },
  });
}

export function useNsfwReviewQuery(minScore: number, status: "pending" | "ignored", page = 1, pageSize = 40) {
  return useQuery({
    queryKey: reviewKeys.nsfwList(minScore, status, page, pageSize),
    queryFn: () => endpoints.fetchNsfwReview(apiClient, { min_score: minScore, status, page, page_size: pageSize }),
    enabled: !isPrivateDoor(),
  });
}

export function useNsfwReviewActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { image_hashes: string[]; action: NsfwReviewAction }) =>
      endpoints.postNsfwReviewAction(apiClient, payload),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: reviewKeys.nsfw() });
      if (vars.action === "move_to_vault") {
        void queryClient.invalidateQueries({ queryKey: photoGridKeys.all });
      }
    },
  });
}

export function useReviewSettingsQuery() {
  return useQuery({
    queryKey: reviewKeys.settings(),
    queryFn: () => endpoints.fetchReviewSettings(apiClient),
    enabled: !isPrivateDoor(),
  });
}

export function useUpdateReviewSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: ReviewSettingsPatch) => endpoints.updateReviewSettings(apiClient, patch),
    onSuccess: data => {
      queryClient.setQueryData(reviewKeys.settings(), data);
    },
  });
}
