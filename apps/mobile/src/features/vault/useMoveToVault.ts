import { useCallback } from "react";
import { Alert } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, endpoints, type ApiClient } from "@librephotos/api-client";
import { useOptionalDbContext } from "@/db/provider";
import { privateDoorOrigin } from "@/features/vault/privateDoor";
import { clearVaultSession, getVaultSession } from "@/features/vault/vaultSession";
import { privateDoorApiClient, serverAddress } from "@/lib/apiClient";
import { useAuthStore } from "@/stores/auth";
import { useToastStore } from "@/stores/toasts";
import { runSync } from "@/sync/run";

export type MoveToVaultResult = {
  ok: boolean;
  imported: number;
  skipped: string[];
};

/**
 * Moves selected library photos into the isolated port 8001 private space via
 * `endpoints.importVaultPhotos`, keeping port 8001 grant auth completely separate
 * from the main library token.
 */
export function useMoveToVault({
  privateClient = privateDoorApiClient,
}: {
  privateClient?: ApiClient;
} = {}) {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const dbCtx = useOptionalDbContext();
  const userId = useAuthStore((s) => s.userId);
  const pushToast = useToastStore((s) => s.push);

  return useCallback(
    async (imageHashes: string[]): Promise<MoveToVaultResult> => {
      if (imageHashes.length === 0) return { ok: false, imported: 0, skipped: [] };

      const session = getVaultSession(privateDoorOrigin(serverAddress()));
      if (!session) {
        Alert.alert(t("vault.unlockRequiredTitle"), t("vault.unlockRequiredMessage"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("vault.openVaultToUnlock"), onPress: () => router.push("/vault") },
        ]);
        return { ok: false, imported: 0, skipped: [] };
      }

      try {
        const res = await endpoints.importVaultPhotos(privateClient, null, imageHashes, session.token);
        if (res.imported > 0) {
          pushToast({ level: "info", message: t("selection.movedToVaultDone", { count: res.imported }) });
          if (dbCtx && userId != null) {
            void runSync(dbCtx.db, { userId, reason: "manual" });
          }
          void queryClient.invalidateQueries();
        } else if (res.skipped.length > 0) {
          pushToast({ level: "error", message: t("selection.movedToVaultSkipped", { count: res.skipped.length }) });
        }
        return { ok: true, imported: res.imported, skipped: res.skipped };
      } catch (error) {
        if (error instanceof ApiError && error.status === 403) {
          if (error.serverCode === "private_door_lan_only") {
            pushToast({ level: "error", message: t("vault.errorLanOnly") });
          } else {
            clearVaultSession();
            pushToast({ level: "error", message: t("vault.lockedByServer403") });
          }
        } else {
          pushToast({ level: "error", message: t("selection.moveToVaultFailed") });
        }
        return { ok: false, imported: 0, skipped: [] };
      }
    },
    [dbCtx, privateClient, pushToast, queryClient, router, t, userId]
  );
}
