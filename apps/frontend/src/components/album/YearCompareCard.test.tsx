import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { YearCompareModal } from "./YearCompareCard";

const { get } = vi.hoisted(() => ({
  get: vi.fn<(url: string) => Promise<unknown>>(),
}));

vi.mock("../../api_client/api", () => ({ apiClient: { get } }));
vi.mock("../../api_client/media/mediaUrl", () => ({
  mediaUrl: { bigThumbnail: (hash: string) => `thumb://${hash}` },
}));
vi.mock("../lightbox", () => ({
  Lightbox: ({ selectedImage, onCloseRequest }: { selectedImage: string; onCloseRequest: () => void }) => (
    <div data-testid="mock-lightbox">
      <span>{selectedImage}</span>
      <button type="button" onClick={onCloseRequest}>
        close-lightbox
      </button>
    </div>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const samplePair = {
  pair_key: "h2020:h2024",
  reason: "same_day" as const,
  label: "05-10",
  year_gap: 4,
  before: {
    id: "1",
    image_hash: "h2020",
    video: false,
    taken: "2020-05-10T09:00:00Z",
    year: 2020,
    place: "Hangzhou",
  },
  after: {
    id: "2",
    image_hash: "h2024",
    video: false,
    taken: "2024-05-10T18:00:00Z",
    year: 2024,
    place: "Shanghai",
  },
};

it("renders a cross-year pair, updates slider clipPath, switches mode, opens lightbox, and exhausts", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  get
    .mockResolvedValueOnce({ pair: samplePair, remaining: 2 })
    .mockResolvedValueOnce({ pair: null, remaining: 0 })
    .mockResolvedValueOnce({
      pair: { ...samplePair, pair_key: "p1:p2", reason: "same_person", label: "Alice", year_gap: 3 },
      remaining: 0,
    });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const findButton = (label: string) =>
    [...document.querySelectorAll("button")].find(el => el.textContent?.includes(label));

  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <YearCompareModal onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });

    await vi.waitFor(() => expect(document.body.textContent).toContain("Same day · 05-10"));
    expect(document.body.textContent).toContain("4y apart");
    expect(document.body.textContent).toContain("2 more pairs");
    expect(get).toHaveBeenCalledWith("/windows/year-compare/?mode=auto");

    const beforeLayer = document.querySelector('[data-testid="year-compare-before-layer"]');
    if (!(beforeLayer instanceof HTMLElement)) throw new Error("Missing before layer");
    expect(beforeLayer.style.clipPath).toBe("inset(0px 50% 0px 0px)");

    const slider = document.querySelector('input[type="range"]');
    if (!(slider instanceof HTMLInputElement)) throw new Error("Missing slider");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(slider, "75");
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(beforeLayer.style.clipPath).toBe("inset(0px 25% 0px 0px)");

    await act(async () => findButton("Open 2020")?.click());
    expect(document.querySelector('[data-testid="mock-lightbox"]')?.textContent).toContain("h2020");
    await act(async () => findButton("close-lightbox")?.click());

    await act(async () => {
      const next = findButton("Next pair");
      next?.click();
      next?.click();
    });
    expect(get).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("You have viewed every available pair in this mode.")
    );
    expect(get).toHaveBeenCalledWith("/windows/year-compare/?mode=auto&exclude=h2020%3Ah2024");

    const personTab = [...document.querySelectorAll("label, button")].find(el => el.textContent === "Person");
    await act(async () => {
      if (personTab instanceof HTMLElement) personTab.click();
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Same person · Alice"));
    expect(document.body.textContent).toContain("0 more pairs");
    expect(get).toHaveBeenLastCalledWith("/windows/year-compare/?mode=person");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("shows empty state when no comparison pairs are available", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  get.mockResolvedValueOnce({ pair: null, remaining: 0 });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <YearCompareModal onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("No cross-year comparison pairs found yet."));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("ignores a delayed response from the previous mode", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  let resolveOld: (value: unknown) => void = () => undefined;
  const old = new Promise<unknown>(resolve => {
    resolveOld = resolve;
  });
  get.mockReturnValueOnce(old).mockResolvedValueOnce({
    pair: { ...samplePair, reason: "same_person", label: "Alice" },
    remaining: 0,
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <YearCompareModal onClose={vi.fn<() => void>()} />
        </MantineProvider>
      );
    });
    const tab = [...document.querySelectorAll("label")].find(el => el.textContent === "Person");
    await act(async () => tab?.click());
    await act(async () => resolveOld({ pair: samplePair, remaining: 5 }));
    expect(document.body.textContent).toContain("Same person · Alice");
    expect(document.body.textContent).toContain("0 more pairs");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
