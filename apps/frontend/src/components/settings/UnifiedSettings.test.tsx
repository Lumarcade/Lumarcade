import { MantineProvider } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { TopBarJobPill } from "../menubars/TopBarJobPill";
import { UnifiedSettings } from "./UnifiedSettings";

beforeAll(() => {
  globalThis.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const navigateMock = vi.hoisted(() => vi.fn<() => void>());
const stubs = vi.hoisted(() => ({
  isAdmin: false,
  busy: false,
  pauseMutate: vi.fn<(id: number) => void>(),
  resumeMutate: vi.fn<(id: number) => void>(),
  idleRecognition: {
    active: false,
    stage: null as "aigc" | "nsfw" | "video_frames" | null,
    processed: 0,
    total: 0,
    remaining: 0,
    updated_at: null as string | null,
  },
  job: null as {
    id: number;
    job_type: number;
    job_type_str: string;
    progress_current: number;
    progress_target: number;
    finished: boolean;
    cancelled: boolean;
    paused?: boolean;
    can_pause?: boolean;
    can_resume?: boolean;
  } | null,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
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
  useIdleRecognitionStatusQuery: () => ({ data: stubs.idleRecognition }),
  useCancelJobMutation: () => ({ mutate: vi.fn<(id: number) => void>(), isPending: false }),
  usePauseJobMutation: () => ({ mutate: stubs.pauseMutate, isPending: false }),
  useResumeJobMutation: () => ({ mutate: stubs.resumeMutate, isPending: false }),
}));

vi.mock("../upload", () => ({
  useOptionalUploadProcessing: () => ({ openImports: [] }),
}));

vi.mock("./Settings", () => ({ Settings: () => <div data-testid="mock-settings" /> }));
vi.mock("./FaceQuickActionsCard", () => ({
  FaceQuickActionsCard: () => <div data-testid="mock-face-quick-actions" />,
}));
vi.mock("./Library", () => ({ Library: () => <div data-testid="mock-library" /> }));
vi.mock("./AdminPage", () => ({ AdminPage: () => <div data-testid="mock-admin" /> }));
vi.mock("./AccessCard", () => ({ AccessCard: () => <div data-testid="mock-access" /> }));
vi.mock("./AccessLimitSetting", () => ({ AccessLimitSetting: () => null }));
vi.mock("./PrivateSpaceSettingsCard", () => ({ PrivateSpaceSettingsCard: () => null }));
vi.mock("./PrivacyVeilSettingsCard", () => ({ PrivacyVeilSettingsCard: () => null }));
vi.mock("./OptionalComponentsCard", () => ({ OptionalComponentsCard: () => null }));
vi.mock("../job/JobList", () => ({ JobList: () => <div data-testid="mock-jobs" /> }));

let container: HTMLDivElement | null = null;
let currentRoot: ReturnType<typeof createRoot> | null = null;

function mount(node: React.ReactElement) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  const root = currentRoot ?? createRoot(container);
  currentRoot = root;
  root.render(node);
}

afterEach(async () => {
  if (currentRoot) {
    const r = currentRoot;
    currentRoot = null;
    await act(async () => {
      r.unmount();
    });
  }
  container?.remove();
  container = null;
  stubs.isAdmin = false;
  stubs.busy = false;
  stubs.job = null;
  stubs.idleRecognition = {
    active: false,
    stage: null,
    processed: 0,
    total: 0,
    remaining: 0,
    updated_at: null,
  };
  navigateMock.mockReset();
  stubs.pauseMutate.mockReset();
  stubs.resumeMutate.mockReset();
});

describe("UnifiedSettings & TopBarJobPill (#14)", () => {
  it("hides system & advanced tab for regular users and shows it for admins", async () => {
    stubs.isAdmin = false;
    await act(async () => {
      mount(
        <MantineProvider>
          <UnifiedSettings />
        </MantineProvider>
      );
    });
    expect(container?.querySelector('[data-testid="settings-tab-system"]')).toBeNull();

    stubs.isAdmin = true;
    await act(async () => {
      mount(
        <MantineProvider>
          <UnifiedSettings />
        </MantineProvider>
      );
    });
    expect(container?.querySelector('[data-testid="settings-tab-system"]')).not.toBeNull();
  });

  it("shows TopBarJobPill only when a background job is running and hides when idle", async () => {
    stubs.busy = false;
    await act(async () => {
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    expect(container?.querySelector('[data-testid="topbar-job-pill"]')).toBeNull();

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
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const pill = container?.querySelector('[data-testid="topbar-job-pill"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("50%");
  });

  it("shows paused status, preserved progress, and pause/resume actions in TopBarJobPill", async () => {
    stubs.busy = true;
    stubs.job = {
      id: 11,
      job_type: 1,
      job_type_str: "Scan Photos",
      progress_current: 4,
      progress_target: 10,
      finished: false,
      cancelled: false,
      paused: false,
      can_pause: true,
      can_resume: false,
    };
    await act(async () => {
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const pill = container?.querySelector('[data-testid="topbar-job-pill"]');
    if (!(pill instanceof HTMLButtonElement)) throw new Error("missing pill");
    expect(pill.getAttribute("data-paused")).toBe("false");
    await act(async () => {
      pill.click();
    });
    const pauseBtn = document.body.querySelector('[data-testid="pause-job-btn"]');
    if (!(pauseBtn instanceof HTMLButtonElement)) throw new Error("missing pause button");
    await act(async () => {
      pauseBtn.click();
    });
    expect(stubs.pauseMutate).toHaveBeenCalledWith(11);

    stubs.busy = false;
    stubs.job = {
      id: 11,
      job_type: 1,
      job_type_str: "Scan Photos",
      progress_current: 4,
      progress_target: 10,
      finished: false,
      cancelled: false,
      paused: true,
      can_pause: false,
      can_resume: true,
    };
    await act(async () => {
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const pausedPill = container?.querySelector('[data-testid="topbar-job-pill"]');
    if (!(pausedPill instanceof HTMLButtonElement)) throw new Error("missing paused pill");
    expect(pausedPill.getAttribute("data-paused")).toBe("true");
    expect(pausedPill.textContent).toContain("40%");
    const pausedHint = document.body.querySelector('[data-testid="topbar-job-paused-hint"]');
    expect(pausedHint).not.toBeNull();
    const resumeBtn = document.body.querySelector('[data-testid="resume-job-btn"]');
    if (!(resumeBtn instanceof HTMLButtonElement)) throw new Error("missing resume button");
    await act(async () => {
      resumeBtn.click();
    });
    expect(stubs.resumeMutate).toHaveBeenCalledWith(11);
  });

  it("shows idle auto-recognition progress in TopBarJobPill when no worker job runs and yields when busy", async () => {
    stubs.busy = false;
    stubs.job = null;
    stubs.idleRecognition = {
      active: true,
      stage: "video_frames",
      processed: 5,
      total: 20,
      remaining: 15,
      updated_at: "2027-01-01T16:00:00Z",
    };
    await act(async () => {
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const idlePill = container?.querySelector('[data-testid="topbar-job-pill"]');
    if (!(idlePill instanceof HTMLButtonElement)) throw new Error("missing idle pill");
    expect(idlePill.getAttribute("data-idle-recognition")).toBe("true");
    expect(idlePill.textContent).toContain("25%");
    await act(async () => {
      idlePill.click();
    });
    expect(document.body.querySelector('[data-testid="topbar-idle-recognition-detail"]')).not.toBeNull();
    const expectedLabel = i18n.t("topBarJob.viewTasks");
    const viewTasksBtn = Array.from(document.body.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes(expectedLabel)
    );
    expect(viewTasksBtn).toBeDefined();
    await act(async () => {
      viewTasksBtn?.click();
    });
    expect(navigateMock).toHaveBeenCalledWith({ to: "/settings", search: { section: "tasks" } });

    // Yields to a running LongRunningJob
    stubs.busy = true;
    stubs.job = {
      id: 12,
      job_type: 1,
      job_type_str: "Scan Photos",
      progress_current: 8,
      progress_target: 10,
      finished: false,
      cancelled: false,
    };
    await act(async () => {
      mount(
        <MantineProvider>
          <TopBarJobPill />
        </MantineProvider>
      );
    });
    const workerPill = container?.querySelector('[data-testid="topbar-job-pill"]');
    expect(workerPill?.getAttribute("data-idle-recognition")).toBe("false");
    expect(workerPill?.textContent).toContain("80%");
  });
});
