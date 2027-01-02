export type BootDiagHandle = {
  stage: string;
  mounted: boolean;
  errors: string[];
  setStage?: (stage: string) => void;
  markMounted?: () => void;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- global augmentation merges into Window
  interface Window {
    __LUMARCADE_BOOT__?: BootDiagHandle;
  }
}

export const DEFAULT_I18N_BOOT_TIMEOUT_MS = 4000;

export function setBootStage(stage: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const boot = window.__LUMARCADE_BOOT__;
  if (!boot) {
    return;
  }
  if (typeof boot.setStage === "function") {
    boot.setStage(stage);
  } else {
    boot.stage = stage;
  }
}

export function markBootMounted(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.__LUMARCADE_BOOT__?.markMounted?.();
}

export async function waitForBootReady(
  wdyr: Promise<unknown>,
  i18n: Promise<unknown>,
  timeoutMs = DEFAULT_I18N_BOOT_TIMEOUT_MS
): Promise<{ i18nTimedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const i18nTimeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => resolve(true), timeoutMs);
  });
  const i18nResolved = i18n.then(
    () => false,
    () => false
  );
  const i18nGuard = Promise.race([i18nResolved, i18nTimeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
  const [, i18nResult] = await Promise.allSettled([wdyr, i18nGuard]);
  return {
    i18nTimedOut: i18nResult.status === "fulfilled" && i18nResult.value,
  };
}
