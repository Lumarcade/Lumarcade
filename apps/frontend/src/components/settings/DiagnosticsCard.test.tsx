import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeepDiagnosticsJob } from "../../api_client/server/hooks";
import i18n from "../../i18n";
import { parseInstant } from "../../util/dateUtils";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { DiagnosticsCard } from "./DiagnosticsCard";

const stubs = vi.hoisted(() => ({
  state: vi.fn<() => Promise<DeepDiagnosticsJob | null>>(),
  fetchDiagnostics: vi.fn<(quick?: boolean) => Promise<Record<string, boolean>>>(),
  exportDiagnostics: vi.fn<() => Promise<Blob>>(),
  startDeepDiagnostics: vi.fn<() => Promise<DeepDiagnosticsJob>>(),
  fetchDeepDiagnosticsStatus: vi.fn<(jobId: string) => Promise<DeepDiagnosticsJob>>(),
  cancelDeepDiagnostics: vi.fn<(jobId: string) => Promise<DeepDiagnosticsJob>>(),
}));

vi.mock("../../api_client/server/hooks", () => ({
  fetchDiagnosticsState: () => stubs.state(),
  fetchDiagnostics: (quick?: boolean) => stubs.fetchDiagnostics(quick),
  exportDiagnostics: () => stubs.exportDiagnostics(),
  startDeepDiagnostics: () => stubs.startDeepDiagnostics(),
  fetchDeepDiagnosticsStatus: (jobId: string) => stubs.fetchDeepDiagnosticsStatus(jobId),
  cancelDeepDiagnostics: (jobId: string) => stubs.cancelDeepDiagnostics(jobId),
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
  await i18n.changeLanguage("en");
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  stubs.state.mockReset().mockResolvedValue(null);
  stubs.fetchDiagnostics.mockReset();
  stubs.exportDiagnostics.mockReset();
  stubs.startDeepDiagnostics.mockReset();
  stubs.fetchDeepDiagnosticsStatus.mockReset();
  stubs.cancelDeepDiagnostics.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container.remove();
});

describe("DiagnosticsCard", () => {
  it("shows lightweight results immediately, polls background deep check, and updates on completion", async () => {
    vi.useFakeTimers();
    stubs.fetchDiagnostics.mockResolvedValue({
      当前服务可用: true,
      "基础检查通过（未核验备份与缩略图文件）": true,
      "AI 默认端口监听": false,
    });
    stubs.startDeepDiagnostics.mockResolvedValue({
      job_id: "job-1",
      status: "running",
      phase: "thumbnails",
      done: 5,
      total: 10,
      report: null,
    });
    stubs.fetchDeepDiagnosticsStatus.mockResolvedValue({
      job_id: "job-1",
      status: "completed",
      phase: "done",
      done: 10,
      total: 10,
      report: {
        当前服务可用: true,
        普通图库运行健康: true,
        备份目录可写: true,
        网格缩略图完整: true,
        "AI 默认端口监听": false,
      },
    });

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <DiagnosticsCard />
        </MantineProvider>
      );
    });

    const checkBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "一键体检");
    expect(checkBtn).toBeDefined();

    await act(async () => checkBtn?.click());
    expect(stubs.fetchDiagnostics).toHaveBeenCalledWith(true);
    expect(container.textContent).toContain("基础检查通过（未核验备份与缩略图文件）");
    expect(container.textContent).toContain("后台深度核验中：核验网格缩略图（5 / 10）");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });

    expect(container.textContent).toContain("普通图库运行正常");
    expect(container.textContent).toContain("最近检查：完整检查");
    expect(container.textContent).toContain("未启用 / 离线（不影响普通图库）");
  });

  it("resumes the same job on remount and uses its server completion time", async () => {
    vi.useFakeTimers();
    const job = { job_id: "active", status: "running", phase: "backups", done: 2, total: 4, report: null } as const;
    stubs.state.mockResolvedValueOnce(job).mockResolvedValueOnce({ ...job, done: 3 });
    const checked_at = "2026-01-01T00:00:00Z";
    stubs.fetchDeepDiagnosticsStatus.mockResolvedValue({
      ...job,
      status: "completed",
      phase: "done",
      checked_at,
      report: { 普通图库运行健康: true },
    });
    const card = (
      <MantineProvider env="test">
        <DiagnosticsCard />
      </MantineProvider>
    );
    await act(async () => root?.render(card));
    expect(container.textContent).toContain("2 / 4");
    await act(async () => root?.render(null));
    await act(async () => root?.render(card));
    expect(container.textContent).toContain("3 / 4");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(stubs.fetchDeepDiagnosticsStatus.mock.calls).toEqual([["active"]]);
    expect(stubs.startDeepDiagnostics).not.toHaveBeenCalled();
    expect(container.textContent).toContain(i18n.t("diagnosticsReport.again"));
    expect(container.textContent).toContain(parseInstant(checked_at).toJSDate().toLocaleString());
  });

  it("allows cancelling background deep check while preserving lightweight results", async () => {
    stubs.fetchDiagnostics.mockResolvedValue({
      当前服务可用: true,
      "基础检查通过（未核验备份与缩略图文件）": true,
    });
    stubs.startDeepDiagnostics.mockResolvedValue({
      job_id: "job-2",
      status: "running",
      phase: "thumbnails",
      done: 1,
      total: 10,
      report: null,
    });
    stubs.cancelDeepDiagnostics.mockResolvedValue({
      job_id: "job-2",
      status: "cancelled",
      phase: "done",
      done: 1,
      total: 10,
      report: null,
    });

    await act(async () => {
      root?.render(
        <MantineProvider env="test">
          <DiagnosticsCard />
        </MantineProvider>
      );
    });

    const checkBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "一键体检");
    await act(async () => checkBtn?.click());

    const cancelBtn = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "取消深检");
    expect(cancelBtn).toBeDefined();

    await act(async () => cancelBtn?.click());
    expect(stubs.cancelDeepDiagnostics).toHaveBeenCalledWith("job-2");
    expect(container.textContent).toContain("已取消深度核验（保留轻量结果）");
    expect(container.textContent).toContain("基础检查通过（未核验备份与缩略图文件）");
  });
});
