import { backupKeys, endpoints } from "@librephotos/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, quietApiClient } from "../../api";

export const recoveryApi = {
  read: () => endpoints.recoveryReport(quietApiClient),
  update: (data: object) => endpoints.recoveryReport(apiClient, data),
  list: () => endpoints.remotePoints(apiClient),
  restore: (source: "local" | "remote", point: string) => endpoints.restorePoint(apiClient, source, point),
  ready: () => endpoints.fetchBackendReadiness(quietApiClient),
};

/** The SQLite backups this install holds; reading it also schedules the daily one (1.6.0.60). */
export const useDatabaseBackupsQuery = () =>
  useQuery({
    queryKey: backupKeys.list(),
    queryFn: () => endpoints.fetchDatabaseBackups(apiClient),
    staleTime: 30_000,
  });

/** Back up now, then read the list again so the new file shows. */
export const useBackupDatabaseMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.runDatabaseBackup(apiClient),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: backupKeys.all }),
  });
};

/**
 * Copy a backup to a folder the user types (1.6.0.75). The daily backup stays on this
 * machine; this is the one that leaves it.
 */
export const useExportDatabaseBackupMutation = () =>
  useMutation({
    mutationFn: (targetDir: string) => endpoints.exportDatabaseBackup(apiClient, targetDir),
  });
