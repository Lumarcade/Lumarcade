import { Button, Stack } from "@mantine/core";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { useLockVaultMutation, useVaultStatusQuery } from "../../api_client/vault/hooks";
import { isPrivateDoor, privateAlbumUrl } from "../../util/privateDoor";
import { STORAGE_KEYS, useStoredState } from "../../util/storage";
import { PageLoader } from "../common/PageLoader";
import { PageHeader } from "../PageHeader";
import { VaultBrowser } from "./VaultBrowser";
import { VaultEntryPanel } from "./VaultEntryPanel";

/** How long a grant stays usable without being used, matching the server's 3 minutes. */
const GRACE_MS = 3 * 60 * 1000;

const SavedGrant = z.object({ token: z.string(), at: z.number() });

/**
 * The private space page. The page never drops straight into the albums: it opens on an entry page
 * that offers "Enter" while the grant is live and asks for the passphrase once it is not.
 *
 * The grant is kept for three minutes of use, in storage so a reload does not throw the user back
 * to the passphrase, and the server renews it on every read while forgetting it after three quiet
 * minutes. "Lock" drops both at once.
 */
export function VaultPage() {
  const { t } = useTranslation();
  const [saved, setSaved] = useStoredState(STORAGE_KEYS.vaultGrant, SavedGrant, { token: "", at: 0 });
  const [entered, setEntered] = useState(false);
  const grant = useMemo(() => (Date.now() - saved.at < GRACE_MS ? saved.token : ""), [saved.at, saved.token]);
  const status = useVaultStatusQuery(grant, true);
  const lock = useLockVaultMutation();
  const doorUrl = !isPrivateDoor() ? privateAlbumUrl() : null;
  const unlocked = Boolean(grant) && status.data?.unlocked === true;
  const minutesLeft = Math.max(1, Math.round((GRACE_MS - (Date.now() - saved.at)) / 60000));

  useEffect(() => {
    if (doorUrl === null || status.isLoading) return;
    if (status.data?.has_passphrase) {
      window.location.replace(doorUrl);
    } else {
      window.location.replace("/settings#private-space");
    }
  }, [doorUrl, status.isLoading, status.data?.has_passphrase]);

  const lockNow = useCallback(() => {
    setEntered(false);
    setSaved(() => ({ token: "", at: 0 }));
    lock.mutate(undefined, { onSettled: () => setSaved(() => ({ token: "", at: 0 })) });
  }, [lock, setSaved]);

  useEffect(() => {
    if (entered && status.data?.unlocked === false) {
      setEntered(false);
      setSaved(() => ({ token: "", at: 0 }));
    }
  }, [entered, status.data?.unlocked, setSaved]);

  useEffect(() => {
    const recheck = () => {
      if (!saved.token || Date.now() - saved.at >= GRACE_MS) {
        setEntered(false);
        if (saved.token || saved.at) {
          setSaved(() => ({ token: "", at: 0 }));
        }
        return;
      }
      void status.refetch();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") recheck();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [saved.at, saved.token, setSaved, status]);

  const onUnlocked = (token: string) => {
    setSaved(() => ({ token, at: Date.now() }));
    setEntered(false);
  };

  return (
    <Stack gap="md">
      {entered && unlocked ? (
        <PageHeader
          title={t("vault.title")}
          actions={
            <Button variant="default" onClick={lockNow}>
              {t("vault.lock")}
            </Button>
          }
        />
      ) : null}
      {doorUrl !== null || status.isLoading ? (
        <PageLoader />
      ) : entered && unlocked ? (
        <VaultBrowser grant={grant} onLock={lockNow} />
      ) : (
        <VaultEntryPanel
          hasPassphrase={status.data?.has_passphrase ?? false}
          gestureEnabled={status.data?.gesture_enabled ?? false}
          defaultUnlockMethod={status.data?.default_unlock_method ?? "passphrase"}
          minutesLeft={minutesLeft}
          onEnter={() => setEntered(true)}
          onLock={lockNow}
          onUnlocked={onUnlocked}
          unlocked={unlocked}
        />
      )}
    </Stack>
  );
}
