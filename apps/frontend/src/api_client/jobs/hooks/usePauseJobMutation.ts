import { endpoints, jobKeys } from "@librephotos/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import i18n from "../../../i18n";
import { notification } from "../../../service/notifications";
import { apiClient } from "../../api";

export const usePauseJobMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.pauseJob(apiClient, id),
    onSuccess: () => {
      notification.jobPaused();
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
      void queryClient.invalidateQueries({ queryKey: jobKeys.worker() });
    },
    onError: () => {
      notification.requestFailed(i18n.t("toasts.pausejobfailedtitle"), i18n.t("toasts.pausejobfailed"));
    },
  });
};
