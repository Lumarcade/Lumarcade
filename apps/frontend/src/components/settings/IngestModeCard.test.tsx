import type { IngestModePatch, IngestModeStatus } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { IngestModeCard } from "./IngestModeCard";

const stubs = vi.hoisted(() => ({
  status: undefined as IngestModeStatus | undefined,
  updateMutate: vi.fn<(patch: IngestModePatch, opts?: unknown) => void>(),
  backfillMutate: vi.fn<(arg: unknown, opts?: unknown) => void>(),
  isPrivateDoor: false,
}));

vi.mock("../../api_client/settings/hooks/useIngestMode", () => ({
  useIngestModeQuery: () => ({ data: stubs.status, isLoading: false }),
  useUpdateIngestModeMutation: () => ({ mutate: stubs.updateMutate, isPending: false }),
  useTriggerIngestBackfillMutation: () => ({ mutate: stubs.backfillMutate, isPending: false }),
}));

vi.mock("../../util/privateDoor", () => ({
  isPrivateDoor: () => stubs.isPrivateDoor,
}));

beforeAll(async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  vi.clearAllMocks();
  stubs.isPrivateDoor = false;
  stubs.status = {
    fast_ingest_only: false,
    fast_ingest_probe_hdr: true,
    ai_enrich_schedule_enabled: false,
    ai_enrich_schedule_hour: 3,
    last_auto_backfill_date: "",
    can_edit: true,
    pending: {
      tags: 2,
      clip: 3,
      faces: 1,
      ocr: 0,
      geolocation: 0,
      bursts: 0,
      video_probe: 1,
      total: 4,
    },
  };
});

let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  document.body.innerHTML = "";
});

describe("IngestModeCard", () => {
  it("toggles fast ingest switches and triggers manual backfill", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <IngestModeCard />
        </MantineProvider>
      );
    });

    expect(container.textContent).toContain("4 items pending AI");

    const switches = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(switches).toHaveLength(3);

    await act(async () => {
      defined(switches[0]).click();
    });
    expect(stubs.updateMutate).toHaveBeenCalledWith({ fast_ingest_only: true }, expect.any(Object));

    const backfillBtn = defined(
      Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(btn =>
        btn.textContent?.includes("Backfill now")
      )
    );
    await act(async () => {
      backfillBtn.click();
    });
    expect(stubs.backfillMutate).toHaveBeenCalledTimes(1);
  });
});
