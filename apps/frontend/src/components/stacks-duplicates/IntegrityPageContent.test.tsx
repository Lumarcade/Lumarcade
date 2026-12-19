/**
 * Organizing > Integrity (1.6.0.41): the counts, the list of broken photos, and
 * "everything is complete" when nothing is wrong.
 */
import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { IntegrityPageContent } from "./IntegrityPageContent";

const stubs = vi.hoisted(() => ({
  data: undefined as Record<string, unknown> | undefined,
  isError: false,
  isFetching: false,
  scanMutate: vi.fn<() => void>(),
  deleteMutate: vi.fn<() => void>(),
  navigate: vi.fn<(opts: unknown) => void>(),
}));

vi.mock("./VideoDateRepair", () => ({ VideoDateRepair: () => null }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => stubs.navigate,
}));

vi.mock("../../api_client/jobs/hooks", () => ({
  useScanPhotosMutation: () => ({ mutate: stubs.scanMutate, isPending: false }),
}));

vi.mock("../../api_client/photos/hooks", () => ({
  useMarkPhotosDeletedMutation: () => ({ mutate: stubs.deleteMutate, isPending: false }),
}));

vi.mock("../../api_client/integrity/hooks", () => ({
  useIntegrityReportQuery: () => ({
    data: stubs.data,
    isPending: false,
    isError: stubs.isError,
    isFetching: stubs.isFetching,
    refetch: vi.fn<() => Promise<unknown>>(() => Promise.resolve()),
  }),
}));

const REPORT = {
  total: 100,
  videos: 80,
  trashed: 2,
  hidden: 0,
  no_file: 1,
  no_thumbnail: 3,
  no_metadata: 5,
  unprobed_videos: 2,
  broken: 6,
  entries: [
    { image_hash: "abc123", path: "D:/library/a.mp4", video: true, reasons: ["missing_thumbnail", "unprobed_video"] },
  ],
  listed_limit: 50,
};

let container: HTMLElement;
let root: Root;

beforeAll(async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  stubs.isError = false;
  stubs.isFetching = false;
  stubs.data = REPORT;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <MantineProvider env="test">
        <IntegrityPageContent />
      </MantineProvider>
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const text = () =>
  Array.from(container.querySelectorAll<HTMLElement>("*"))
    .filter(el => el.tagName !== "STYLE" && el.children.length === 0)
    .map(el => el.textContent ?? "")
    .join(" ");

describe("the integrity report", () => {
  it("says how many photos have a problem and lists the first ones", () => {
    expect(text()).toContain("6 of 100 photos have a problem");
    expect(text()).toContain("a.mp4");
    expect(text()).toContain("abc123");
    expect(text()).toContain(i18n.t("integrity.reason.missing_thumbnail"));
    expect(text()).toContain(i18n.t("integrity.reason.unprobed_video"));
    expect(text()).toContain(i18n.t("integrity.rescanFix"));
  });

  it("says everything is complete when nothing is broken", async () => {
    stubs.data = { ...REPORT, broken: 0, no_file: 0, no_thumbnail: 0, unprobed_videos: 0, entries: [] };
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <IntegrityPageContent />
        </MantineProvider>
      );
    });

    expect(text()).toContain("All 100 photos are complete");
    expect(text()).not.toContain("abc123");
  });

  it("offers a retry when the report did not load", async () => {
    stubs.isError = true;
    stubs.data = undefined;
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <IntegrityPageContent />
        </MantineProvider>
      );
    });

    // ListEmptyState brings its own "could not load" wording for a failure.\n    expect(text()).toContain(i18n.t("errors.couldnotload"));
  });
});
