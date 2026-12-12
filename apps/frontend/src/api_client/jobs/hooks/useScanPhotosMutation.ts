import { albumKeys, endpoints, jobKeys, serverKeys, statsKeys } from "@librephotos/api-client";
import { useMutation } from "@tanstack/react-query";
import { notification } from "../../../service/notifications";
import { apiClient, queryClient } from "../../api";
import { startJob } from "../startJob";

export const useScanPhotosMutation = ({ announce = true }: { announce?: boolean } = {}) =>
  useMutation({
    mutationFn: async () => {
      // Already running: startJob says so and the page follows that job.
      const start = await startJob(() => endpoints.scanPhotos(apiClient));
      if (start.alreadyRunning) {
        return;
      }
      if (announce) notification.startPhotoScan();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: albumKeys.autoAlbums() });
      void queryClient.invalidateQueries({ queryKey: jobKeys.all });
      void queryClient.invalidateQueries({ queryKey: jobKeys.worker() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.counts() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.photoMonthCounts() });
      void queryClient.invalidateQueries({ queryKey: serverKeys.stats() });
      void queryClient.invalidateQueries({ queryKey: serverKeys.storageStats() });
    },
  });
