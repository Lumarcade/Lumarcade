import { MantineProvider } from "@mantine/core";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TopBarJobPill } from "../menubars/TopBarJobPill";
import { UnifiedSettings } from "./UnifiedSettings";

beforeAll(() => {
  globalThis.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const stubs = vi.hoisted(() => ({
  isAdmin: false,
  busy: false,
  job: null as { id: number; job_type: number; job_type_str: string; progress_current: number; progress_target: number; finished: boolean; cancelled: boolean } | null,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("../../api_client/auth", () => ({
  useAccessToken: () => ({ data: { access: { user_id: 1, is_admin: stubs.isAdmin } } }),
}));

vi.mock("../../api_client/user/hooks", () => ({
  useFetchUserSelfDetailsQuery: () => ({
    data: { id: 1, username: "u", is_superuser: stubs.isAdmin },
  }),
}));

vi.mock("../../hooks/useJobQueue", () => ({
  useJobQueue: () => ({ busy: stubs.busy, job: stubs.job }),
}));

vi.mock("../../api_client/jobs/hooks", () => ({
  useCancelJobMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("../upload", () => ({
  useOptionalUploadProcessing: () => ({ openImports: [] }),
}));

vi.mock("./Settings", () => ({ Settings: () => <div data-testid="mock-settings" /> }));
vi.mock("./Library", () => ({ Library: () => <div data-testid="mock-library" /> }));
vi.mock("./AdminPage", () => ({ AdminPage: () => <div data-testid="mock-admin" /> }));
vi.mock("./AccessCard", () => ({ AccessCard: () => <div data-testid="mock-access" /> }));
vi.mock("./AccessLimitSetting", () => ({ AccessLimitSetting: () => null }));
vi.mock("./PrivateSpaceSettingsCard", () => ({ PrivateSpaceSettingsCard: () => null }));
vi.mock("./PrivacyVeilSettingsCard", () => ({ PrivacyVeilSettingsCard: () => null }));
vi.mock("./OptionalComponentsCard", () => ({ OptionalComponentsCard: () => null }));
vi.mock("../job/JobList", () => ({ JobList: () => <div data-testid="mock-jobs" /> }));

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
  stubs.isAdmin = false;
  stubs.busy = false;
  stubs.job = null;
});

describe("UnifiedSettings & TopBarJobPill (#14)", () => {
  it("hides system & advanced tab for regular users and shows it for admins", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    stubs.isAdmin = false;
    await act(async () => {
      root.render(
        <MantineProvider>
          <UnifiedSettings />
        </MantineProvider>
      );
    });
    expect(container.querySelector('[data-testid="settings-tab-system"]')).toBeNull();

    stubs.isAdmin = true;
    await act(async () => {
      root.render(
        <MantineProvider>
          <UnifiedSettings />
        </MantineProvider>
      );
    });
    expect(container.querySelector('[data-testid="settings-tab-system"]')).not.toBeNull();
  });

  it("shows TopBarJobPill only when a background job is running and hides when idle", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    stubs.busy = false;
    await act(async () => {
      root.render(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    expect(container.querySelector('[data-testid="topbar-job-pill"]')).toBeNull();

    stubs.busy = true;
    stubs.job = {
      id: 9,
      job_type: 1,
      job_type_str: "Scan Photos",
      progress_current: 5,
      progress_target: 10,
      finished: false,
      cancelled: false,
    };
    await act(async () => {
      root.render(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const pill = container.querySelector('[data-testid="topbar-job-pill"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("50%");
  });
});
