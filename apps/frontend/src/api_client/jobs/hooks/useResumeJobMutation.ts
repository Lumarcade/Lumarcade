import { endpoints, jobKeys } from "@librephotos/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import i18n from "../../../i18n";
import { notification } from "../../../service/notifications";
import { apiClient } from "../../api";

export const useResumeJobMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.resumeJob(apiClient, id),
    onSuccess: () => {
      notification.jobResumed();
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
      void queryClient.invalidateQueries({ queryKey: jobKeys.worker() });
    },
    onError: () => {
      notification.requestFailed(i18n.t("toasts.resumejobfailedtitle"), i18n.t("toasts.resumejobfailed"));
    },
  });
};
