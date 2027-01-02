import fs from "node:fs";
import path from "node:path";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_I18N_BOOT_TIMEOUT_MS, waitForBootReady } from "./boot";
import { RootErrorBoundary } from "./components/common/RootErrorBoundary";

vi.mock("./service/errorReporting/reportBrowserError", () => ({
  reportBrowserError: vi.fn<(error: unknown) => void>(),
}));

function BrokenChild(): React.ReactNode {
  throw new TypeError("Render crash boom");
}

describe("index.html boot placeholder and ES5 diagnostics", () => {
  const indexHtmlPath = path.resolve(__dirname, "../index.html");
  const html = fs.readFileSync(indexHtmlPath, "utf-8");

  it("includes a visible loading placeholder inside #root", () => {
    expect(html).toContain('data-boot-placeholder="1"');
    expect(html).toContain("正在加载 Lumarcade…");
  });

  it("uses capture-phase error listener, independent body overlay, and pure ES5 syntax", () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1] ?? "");
    const diagScript = scripts.find(script => script.includes("showBootDiag"));
    expect(diagScript).toBeDefined();
    const code = diagScript ?? "";

    expect(code).toMatch(/window\.addEventListener\(\s*"error"[\s\S]*?,\s*true\s*\)/);
    expect(code).toContain("document.body || document.documentElement");
    expect(code).not.toContain("root.childNodes.length > 0");
    expect(code).toContain("刷新重试");
    expect(code).toContain("复制诊断信息");

    // Ensure pure ES5 syntax for older mobile browser engines.
    expect(code).not.toContain("?.");
    expect(code).not.toContain("??");
    expect(code).not.toContain("=>");
    expect(code).not.toMatch(/\b(?:const|let)\b/);
    expect(code).not.toContain("`");
  });
});

describe("RootErrorBoundary", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders children when no error occurs", async () => {
    await act(async () => {
      root.render(
        <RootErrorBoundary>
          <div>Healthy app</div>
        </RootErrorBoundary>
      );
    });
    expect(container.textContent).toContain("Healthy app");
  });

  it("shows error summary and recovery buttons when a child throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      root.render(
        <RootErrorBoundary>
          <BrokenChild />
        </RootErrorBoundary>
      );
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("TypeError: Render crash boom");
    const buttonTexts = [...container.querySelectorAll("button")].map(btn => btn.textContent ?? "");
    expect(buttonTexts.some(text => text.includes("刷新重试"))).toBe(true);
    expect(buttonTexts.some(text => text.includes("复制错误信息"))).toBe(true);
  });
});

describe("waitForBootReady", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("unblocks rendering after timeout when i18nReady hangs", async () => {
    vi.useFakeTimers();
    const neverResolvingI18n = new Promise<void>(() => {});
    const readyPromise = waitForBootReady(Promise.resolve(), neverResolvingI18n, DEFAULT_I18N_BOOT_TIMEOUT_MS);

    await vi.advanceTimersByTimeAsync(DEFAULT_I18N_BOOT_TIMEOUT_MS);
    await expect(readyPromise).resolves.toEqual({ i18nTimedOut: true });
  });

  it("resolves immediately without timeout when i18nReady finishes quickly", async () => {
    await expect(waitForBootReady(Promise.resolve(), Promise.resolve(), 4000)).resolves.toEqual({
      i18nTimedOut: false,
    });
  });
});
