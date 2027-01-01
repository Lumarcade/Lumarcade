import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AIRestoreCard } from "./AIRestoreCard";

const stubs = vi.hoisted(() => ({
  save: vi.fn<(patch: unknown, options: unknown) => void>(),
  data: { enabled: true, comfyui_launch_path: "old.cmd", comfyui_idle_shutdown_minutes: 5 },
}));
vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({
  useOptionalComponentsQuery: () => ({ data: [] }),
}));
vi.mock("../../api_client/server/useAIRestore", () => ({
  useAIRestoreConfigQuery: () => ({ data: stubs.data }),
  useUpdateAIRestoreConfigMutation: () => ({ mutate: stubs.save }),
  useTestAIRestoreMutation: () => ({}),
}));
vi.mock("./OptionalComponentModal", () => ({ OptionalComponentModal: () => null }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

describe("AI restore settings", () => {
  it("saves the startup path and idle timeout", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <MantineProvider>
          <AIRestoreCard />
        </MantineProvider>
      )
    );
    const inputs = container.querySelectorAll("input");
    const path = Array.from(inputs).find(input => input.value === "old.cmd");
    const idle = Array.from(inputs).find(input => input.value === "5");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!path || !idle || !setValue) throw new Error("Settings inputs unavailable");
    await act(async () => {
      setValue.call(path, "C:\\ComfyUI\\start.cmd");
      path.dispatchEvent(new Event("input", { bubbles: true }));
      setValue.call(idle, "25");
      idle.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = Array.from(container.querySelectorAll("button")).find(button =>
      button.textContent?.includes("airestore.save")
    );
    await act(async () => save?.click());
    expect(stubs.save).toHaveBeenCalledWith(
      expect.objectContaining({ comfyui_launch_path: "C:\\ComfyUI\\start.cmd", comfyui_idle_shutdown_minutes: 25 }),
      expect.any(Object)
    );
    await act(async () => root.unmount());
    container.remove();
  });
});
