import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ComponentPropsWithoutRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { FindSimilar } from "./FindSimilar";

const { get } = vi.hoisted(() => ({
  get: vi.fn<() => Promise<{ status: string; items: { image_hash: string; date: string; score: number }[] }>>(
    async () => ({
      status: "no_vector",
      items: [],
    })
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, to, ...props }: ComponentPropsWithoutRef<"a"> & { params: { id: string }; to: string }) => (
    <a {...props} href={to.replace("$id", params.id)} />
  ),
}));
vi.mock("../../api_client/api", () => ({ apiClient: { get } }));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => hash } }));

it("loads a similar-image search on request and explains missing vectors", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    await act(async () =>
      root.render(
        <MantineProvider env="test">
          <QueryClientProvider client={client}>
            <FindSimilar hash="sample" />
          </QueryClientProvider>
        </MantineProvider>
      )
    );
    expect(get).not.toHaveBeenCalled();
    await act(async () =>
      [...document.querySelectorAll("button")].find(button => button.textContent === "Find similar images")?.click()
    );
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/windows/photos/sample/similar/"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("This image has no searchable vector yet."));
    const close = document.querySelector<HTMLButtonElement>(".mantine-Modal-close");
    expect(close).toBeDefined();
    await act(async () => close?.click());
    get.mockResolvedValueOnce({
      status: "ok",
      items: [{ image_hash: "match", date: "2020-01-02T00:00:00Z", score: 0.86 }],
    });
    await act(async () =>
      [...document.querySelectorAll("button")].find(button => button.textContent === "Find similar images")?.click()
    );
    await vi.waitFor(() => expect(document.body.textContent).toContain("86% 2020-01-02"));
    expect(document.querySelector('a[href="/photo/match"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
