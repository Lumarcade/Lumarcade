import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { FaceQuickActionsCard } from "./FaceQuickActionsCard";

const stubs = vi.hoisted(() => ({
  trainMutate: vi.fn<() => void>(),
  rebuildMutateAsync: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  setMode: vi.fn<(mode: string) => void>(),
  notifySuccess: vi.fn<(msg: string) => void>(),
}));

vi.mock("../../api_client/faces", () => ({
  useTrainFacesMutation: () => ({ mutate: stubs.trainMutate, isPending: false }),
}));

vi.mock("../../api_client/settings/hooks", () => ({
  useGetSettingsQuery: () => ({ data: { face_recognition_model: "antelopev2" } }),
  useRebuildFacesMutation: () => ({ mutateAsync: stubs.rebuildMutateAsync, isPending: false }),
}));

vi.mock("../../api_client/user/hooks/useCurrentUserSelfDetailsQuery", () => ({
  useCurrentUserSelfDetailsQuery: () => ({
    data: { min_samples: 2, cluster_selection_epsilon: 0.85 },
  }),
}));

vi.mock("../../hooks/useJobQueue", () => ({
  useJobQueue: () => ({ busy: false, job: null }),
}));

vi.mock("./useSettingsMode", () => ({
  useSettingsMode: () => ({ mode: "simple", setMode: stubs.setMode, isFull: false }),
}));

vi.mock("../../service/notifications", () => ({
  notification: { success: stubs.notifySuccess, error: vi.fn<() => void>() },
}));

let container: HTMLDivElement | null = null;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("zh_Hans");
});

afterEach(() => {
  container?.remove();
  container = null;
  stubs.trainMutate.mockClear();
  stubs.rebuildMutateAsync.mockClear();
  stubs.setMode.mockClear();
  stubs.notifySuccess.mockClear();
});

describe("FaceQuickActionsCard", () => {
  it("hides admin-only actions for regular users and runs recluster", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <MantineProvider>
          <FaceQuickActionsCard isAdmin={false} />
        </MantineProvider>
      );
    });

    expect(container.querySelector('[data-testid="face-quick-rebuild-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="face-quick-model-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="face-quick-model-badge"]')?.textContent).toContain("antelopev2");

    const reclusterBtn = container.querySelector<HTMLButtonElement>('[data-testid="face-quick-recluster-btn"]');
    await act(async () => {
      reclusterBtn?.click();
    });
    expect(stubs.trainMutate).toHaveBeenCalledTimes(1);
  });

  it("shows admin rebuild button with confirmation modal", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onOpenSection = vi.fn<(s: string) => void>();

    await act(async () => {
      root.render(
        <MantineProvider>
          <FaceQuickActionsCard isAdmin onOpenSection={onOpenSection} />
        </MantineProvider>
      );
    });

    const modelBtn = container.querySelector<HTMLButtonElement>('[data-testid="face-quick-model-btn"]');
    expect(modelBtn).not.toBeNull();
    await act(async () => {
      modelBtn?.click();
    });
    expect(onOpenSection).toHaveBeenCalledWith("system");

    const rebuildBtn = container.querySelector<HTMLButtonElement>('[data-testid="face-quick-rebuild-btn"]');
    expect(rebuildBtn).not.toBeNull();
    await act(async () => {
      rebuildBtn?.click();
    });

    const confirmBtns = Array.from(document.body.querySelectorAll("button"));
    const confirm = confirmBtns.find(b => b.textContent?.includes("清空并重新识别"));
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm?.click();
    });
    expect(stubs.rebuildMutateAsync).toHaveBeenCalledTimes(1);
  });
});
