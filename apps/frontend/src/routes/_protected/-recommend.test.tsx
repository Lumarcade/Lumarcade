import { MantineProvider } from "@mantine/core";
import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";

const state = vi.hoisted(() => ({
  page: undefined as ComponentType | undefined,
  door: false,
  recaps: vi.fn(() => ({ data: [] as import("../../api_client/integrity/hooks").EventRecap[] })),
  memories: vi.fn(() => ({ data: { results: [] }, isLoading: false })),
  roam: vi.fn(() => ({ data: [] as { image_hash: string }[], isLoading: false })),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute:
    () =>
    ({ component }: { component: ComponentType }) => {
      state.page = component;
      return {};
    },
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock("../../components/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("../../components/PageBody", () => ({
  PageBody: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("../../util/privateDoor", () => ({ isPrivateDoor: () => state.door }));
vi.mock("../../api_client/integrity/hooks", () => ({ useEventRecaps: state.recaps }));
vi.mock("../../api_client/memories", () => ({ useFetchMemoriesQuery: state.memories }));
vi.mock("../../api_client/photos/hooks/useRoamPhotosQuery", () => ({ useRoamPhotosQuery: state.roam }));
vi.mock("../../api_client/media/mediaUrl", () => ({ mediaUrl: { bigThumbnail: (hash: string) => "/thumb/" + hash } }));
vi.mock("../../components/album/BlindBoxCard", () => ({ BlindBoxModal: () => null }));
vi.mock("../../components/album/YearCompareCard", () => ({ YearCompareModal: () => null }));
vi.mock("../../components/album/StoryPickerModal", () => ({ StoryPickerModal: () => null }));
vi.mock("../../components/album/StoryDrawer", () => ({ useStory: () => ({ panel: null }) }));

beforeAll(async () => {
  await i18n.changeLanguage("en");
  await import("./recommend");
});
function render(door: boolean) {
  state.door = door;
  const Page = defined(state.page);
  return renderToStaticMarkup(
    <MantineProvider>
      <Page />
    </MantineProvider>
  );
}
describe("recommendations", () => {
  it("does not mount either library query through the private door", () => {
    state.recaps.mockClear();
    state.memories.mockClear();
    state.roam.mockClear();
    expect(render(true)).toContain(i18n.t("hub.private"));
    expect(state.recaps).not.toHaveBeenCalled();
    expect(state.memories).not.toHaveBeenCalled();
    expect(state.roam).not.toHaveBeenCalled();
  });
  it("uses the event cover independently of roam", () => {
    state.recaps.mockReturnValueOnce({
      data: [{ id: 7, date: "2024-08-01", town: "Shanghai", cover: "event7", hashes: ["event7", "other"], total: 2 }],
    });
    const html = render(false);
    expect(html).toContain("/thumb/event7");
    expect(html).toContain("Trip to Shanghai");
    expect(html).toContain("/album/events/");
  });
  it("keeps all five entries accessible with no history", () => {
    state.roam.mockReturnValue({ data: [], isLoading: false });
    const html = render(false);
    expect(html).toContain(i18n.t("hub.empty"));
    for (const key of ["today", "compare", "blind", "roam", "story"] as const)
      expect(html).toContain(i18n.t(`hub.${key}`));
  });
  it("uses available covers for small libraries and keeps deep links", () => {
    state.roam.mockReturnValue({ data: [{ image_hash: "one" }], isLoading: false });
    const html = render(false);
    expect(state.roam).toHaveBeenCalledWith([], false, true, { coverSafe: true });
    expect(html).toContain("/thumb/one");
    expect(html).toContain('href="/memories"');
    expect(html).toContain('href="/roam"');
    expect(html).toContain(i18n.t("hub.noDay"));
  });
});
