import { MantineProvider } from "@mantine/core";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { DiagnosticsCard } from "./DiagnosticsCard";

const stubs = vi.hoisted(() => ({
  fetchDiagnostics: vi.fn<() => Promise<Record<string, boolean>>>(),
  exportDiagnostics: vi.fn<() => Promise<Blob>>(),
}));

vi.mock("../../api_client/server/hooks", () => ({
  fetchDiagnostics: () => stubs.fetchDiagnostics(),
  exportDiagnostics: () => stubs.exportDiagnostics(),
}));

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  setUpMantineDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  stubs.fetchDiagnostics.mockReset();
  stubs.exportDiagnostics.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = undefined;
  }
  container.remove();
});

describe("DiagnosticsCard", () => {
  it("keeps ordinary library healthy when optional ComfyUI is offline, shows guidance for core issues, and updates on re-check", async () => {
    stubs.fetchDiagnostics
      .mockResolvedValueOnce({
        当前服务可用: true,
        普通图库运行健康: false,
        备份目录可写: false,
        网格缩略图完整: false,
        "AI 默认端口监听": false,
      })
      .mockResolvedValueOnce({
        当前服务可用: true,
        普通图库运行健康: true,
        备份目录可写: true,
        网格缩略图完整: true,
        "AI 默认端口监听": false,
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
    expect(container.textContent).toContain("普通图库存在需要处理的项");
    expect(container.textContent).toContain("受影响功能：影响升级前自动备份与手动备份写入");
    expect(container.textContent).toContain("下一步操作：检查数据目录下的 db/backups 文件夹权限");
    expect(container.textContent).toContain("受影响功能：部分照片在时间线网格中可能出现空白");
    expect(container.textContent).toContain("未启用 / 离线（不影响普通图库）");

    // Re-check after recovery
    await act(async () => checkBtn?.click());
    expect(container.textContent).toContain("普通图库运行正常");
    expect(container.textContent).toContain("最近检查：完整检查");
    expect(container.textContent).not.toContain("普通图库存在需要处理的项");
    expect(container.textContent).toContain("未启用 / 离线（不影响普通图库）");
  });
});
