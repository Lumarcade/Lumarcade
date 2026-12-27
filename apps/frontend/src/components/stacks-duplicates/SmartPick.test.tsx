import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { SmartPick } from "./SmartPick";

const api = vi.hoisted(() => ({
  get: vi.fn(async () => ({ best: "b", members: ["a", "b"], reasons: ["sharp"], enhanced: false })),
  request: vi.fn(async () => undefined),
}));
vi.mock("../../api_client/api", () => ({ apiClient: api }));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => hash } }));

it("shows a basic pick, previews it and sends only the reviewed snapshot on explicit action", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const client = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  const close = vi.fn<() => void>();
  const preview = vi.fn<(id: string) => void>();
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MantineProvider env="test">
            <SmartPick
              kind="burst"
              group="g"
              photos={[
                { id: "a", image_hash: "x" },
                { id: "b", image_hash: "y" },
              ]}
              onClose={close}
              onPreview={preview}
            />
          </MantineProvider>
        </QueryClientProvider>
      );
    });
    await vi.waitFor(async () => {
      await act(async () => new Promise<void>(resolve => setTimeout(resolve, 0)));
      expect(container.textContent).toContain("Sharper image");
    });
    expect(container.textContent).toContain("Download optional eye detection");
    const buttons = container.querySelectorAll("button");
    if (!buttons[0] || !buttons[1]) throw new Error("Missing pick controls");
    await act(async () => buttons[0]?.click());
    expect(preview).toHaveBeenCalledWith("b");
    expect(api.request).not.toHaveBeenCalled();
    await act(async () => buttons[1]?.click());
    expect(api.request).toHaveBeenCalledWith("/windows/smart-pick/", {
      method: "POST",
      body: { kind: "burst", group: "g", best: "b", members: ["a", "b"] },
    });
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
