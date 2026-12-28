/**
 * Organizing > Duplicates.
 *
 * - "Delete group" and "Delete selected" ran at once. Deleting a resolved group
 *   also throws away its Revert history, so both ask first now.
 * - The selection outlived page and filter changes, so Select all showed the
 *   wrong state and Delete selected hit groups that were no longer on screen.
 * - The empty state said "All duplicate groups have been reviewed" even when
 *   detection had never found anything.
 * - A page past the end is a 404 (backend api/drf/pagination.py): emptying the last
 *   page steps back a page.
 */
import { ApiError } from "@librephotos/api-client";
import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";
import { DuplicatesPageContent } from "./DuplicatesPageContent";

type PageState = {
  pages: Record<number, { id: string }[]>;
  numPages: number;
  stats: Record<string, number> | undefined;
  requested: number[];
};

const stubs = vi.hoisted(() => {
  const state: PageState = { pages: {}, numPages: 1, stats: undefined, requested: [] };
  return {
    deleteDuplicate: vi.fn<(id: string) => Promise<void>>(),
    detectDuplicates: vi.fn<(options: Record<string, unknown>) => void>(),
    quickScan: vi.fn<(options: Record<string, unknown>, callback?: unknown) => void>(),
    dismissDuplicate: vi.fn<(id: string) => void>(),
    autoResolve: vi.fn<(request: { ids: string[]; trashOthers?: boolean }, options?: unknown) => void>(),
    user: undefined as { duplicate_sensitivity: string; duplicate_clear_existing: boolean } | undefined,
    ...state,
  };
});

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn<(options: unknown) => void>() }));
vi.mock("../lightbox", () => ({ Lightbox: () => null }));
vi.mock("../../api_client/auth", () => ({ useAccessToken: () => ({ data: { access: { user_id: "1" } } }) }));
vi.mock("../../api_client/user/hooks", () => ({ useFetchUserSelfDetailsQuery: () => ({ data: stubs.user }) }));

const duplicate = (id: string) => ({
  id,
  duplicate_type: "exact_copy",
  duplicate_type_display: "Exact copies",
  review_status: "pending",
  review_status_display: "Pending review",
  photo_count: 2,
  potential_savings: 0,
  similarity_score: null,
  created_at: "2026-10-01T00:00:00Z",
  kept_photo: null,
  preview_photos: [],
});

vi.mock("../../api_client/duplicates", () => {
  const idle = () => ({ mutate: vi.fn<(...args: unknown[]) => void>(), isPending: false });
  return {
    useDeleteDuplicateMutation: () => ({ mutateAsync: stubs.deleteDuplicate }),
    useDetectDuplicatesMutation: () => ({ mutate: stubs.detectDuplicates, isPending: false }),
    useQuickScanDuplicatesMutation: () => ({ mutate: stubs.quickScan, isPending: false }),
    useUpdateDuplicateMetaMutation: idle,
    useDismissDuplicateMutation: () => ({ mutate: stubs.dismissDuplicate, isPending: false }),
    useAutoResolveDuplicatesMutation: () => ({ mutate: stubs.autoResolve, isPending: false }),
    usePreviewDuplicatesMutation: () => ({ mutate: vi.fn<(...args: unknown[]) => void>(), isPending: false }),
    useResolveDuplicateMutation: idle,
    useRevertDuplicateMutation: idle,
    useDuplicateQuery: () => ({ data: undefined, isLoading: false }),
    useDuplicateStatsQuery: () => ({ data: stubs.stats }),
    useDuplicatesQuery: ({ page }: { page: number }) => {
      stubs.requested.push(page);
      const rows = stubs.pages[page];
      if (rows === undefined) {
        return {
          data: undefined,
          isLoading: false,
          error: new ApiError(404, "/duplicates", "Not Found", undefined, "Invalid page."),
        };
      }
      const results = rows.map(({ id }) => duplicate(id));
      return {
        data: { results, count: results.length * stubs.numPages, num_pages: stubs.numPages, page },
        isLoading: false,
        error: null,
      };
    },
  };
});

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;

beforeAll(async () => {
  // jsdom has no matchMedia, MantineProvider and useMediaQuery need it
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  // jsdom has no ResizeObserver either (ScrollArea, SegmentedControl)
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage("en");
}, 60000);

beforeEach(() => {
  stubs.deleteDuplicate.mockReset().mockResolvedValue(undefined);
  stubs.detectDuplicates.mockReset();
  stubs.quickScan.mockReset();
  stubs.dismissDuplicate.mockReset();
  stubs.autoResolve.mockReset();
  stubs.user = undefined;
  stubs.pages = { 1: [{ id: "a" }, { id: "b" }], 2: [{ id: "c" }, { id: "d" }] };
  stubs.numPages = 2;
  stubs.requested = [];
  stubs.stats = { total_duplicates: 4, pending_duplicates: 4, resolved_duplicates: 0, dismissed_duplicates: 0 };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(
      // env="test": no transitions or portals, so menus and dialogs render in place
      <MantineProvider env="test">
        <DuplicatesPageContent />
      </MantineProvider>
    );
  });
}

/** The element a test goes on to use: missing, the test fails here and says what was missing. */
function rendered<T>(element: T | null | undefined, what: string): T {
  if (element === null || element === undefined) throw new Error(`${what} is not rendered`);
  return element;
}

const buttons = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
const button = (label: string) =>
  rendered(
    buttons().find(el => el.textContent === label),
    `the ${label} button`
  );
const click = async (element: HTMLElement) => {
  await act(async () => {
    element.click();
  });
};
const selectAll = () =>
  rendered(
    Array.from(container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")).find(input =>
      input.closest("label, .mantine-Checkbox-root")?.textContent?.includes("Select all")
    ),
    "the Select all checkbox"
  );

// The whole page with its menus and confirmation dialogs, and the first test of the file also pays
// the cold start of rendering it: up to 1 s of CPU. The default 5 s left no room on a busy machine.
describe("deleting duplicate groups", { timeout: 15_000 }, () => {
  it("asks before deleting a single group", async () => {
    await render();
    // Each card's icon-only "..." menu holds Delete group (the filter menus have labels)
    const cardMenus = Array.from(container.querySelectorAll<HTMLButtonElement>("button[aria-haspopup=menu]")).filter(
      target => !target.textContent
    );
    await click(rendered(cardMenus[0], "the first card menu"));
    await click(button("Delete group"));

    expect(stubs.deleteDuplicate).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Delete duplicate group?");

    await click(button("Delete"));
    expect(stubs.deleteDuplicate).toHaveBeenCalledTimes(1);
    expect(stubs.deleteDuplicate).toHaveBeenCalledWith("a");
  });

  it("asks before deleting the selection, then deletes only that", async () => {
    await render();
    await click(selectAll());
    expect(container.textContent).toContain("2 selected");

    await click(button("Delete selected"));
    expect(container.textContent).toContain("Delete 2 duplicate groups?");
    expect(stubs.deleteDuplicate).not.toHaveBeenCalled();

    await click(button("Delete"));
    expect(stubs.deleteDuplicate.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    expect(container.textContent).not.toContain("2 selected");
  });

  it("keeps the groups whose delete failed selected, and only those", async () => {
    stubs.deleteDuplicate.mockImplementation(async id => {
      if (id === "b") throw new Error("refused");
    });
    await render();
    await click(selectAll());
    await click(button("Delete selected"));
    await click(button("Delete"));

    expect(container.textContent).toContain("1 selected");
    expect(container.textContent).not.toContain("Delete 2 duplicate groups?");
  });

  it("does nothing when the confirmation is cancelled", async () => {
    await render();
    await click(selectAll());
    await click(button("Delete selected"));
    await click(button("Cancel"));

    expect(stubs.deleteDuplicate).not.toHaveBeenCalled();
    expect(container.textContent).toContain("2 selected");
  });
});

describe("detection options", { timeout: 15_000 }, () => {
  it("keeps an option picked when the user's settings are fetched again", async () => {
    stubs.user = { duplicate_sensitivity: "normal", duplicate_clear_existing: false };
    await render();
    await click(button("Detection options"));
    const clearPending = rendered(
      Array.from(document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")).find(input =>
        input.closest(".mantine-Checkbox-root")?.textContent?.includes("Clear pending duplicates")
      ),
      "the Clear pending checkbox"
    );
    await click(clearPending);

    // A window focus reads the user's settings again.
    stubs.user = { ...stubs.user };
    await render();
    await click(button(i18n.t("duplicates.deepScan")));

    expect(stubs.detectDuplicates).toHaveBeenCalledWith(expect.objectContaining({ clear_pending: true }));
  });

  it("triggers quick scan in strict and loose video modes", async () => {
    await render();
    await click(button(i18n.t("duplicates.quickScan")));
    expect(stubs.quickScan).toHaveBeenCalledWith({ mode: "strict" }, expect.anything());

    const looseSwitch = rendered(
      Array.from(container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")).find(input =>
        input.closest(".mantine-Switch-root")?.textContent?.includes(i18n.t("duplicates.quickScanLooseVideo"))
      ),
      "the loose video quick scan switch"
    );
    await click(looseSwitch);
    await click(button(i18n.t("duplicates.quickScan")));
    expect(stubs.quickScan).toHaveBeenLastCalledWith({ mode: "loose" }, expect.anything());
  });
});

describe("detection option checkboxes", { timeout: 15_000 }, () => {
  it("each turns off and on again", async () => {
    await render();
    await click(button("Detection options"));
    const options = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")).filter(input =>
      ["Exact file copies", "Visual duplicates", "Clear pending duplicates"].some(label =>
        input.closest(".mantine-Checkbox-root")?.textContent?.includes(label)
      )
    );
    expect(options).toHaveLength(3);

    for (const option of options) {
      const initial = option.checked;
      await click(option);
      await click(option);
      await click(option);
      expect(option.checked).toBe(!initial);
      await click(option);
      expect(option.checked).toBe(initial);
    }
  });
});

describe("marking groups as not duplicates (1.6.0.36)", { timeout: 15_000 }, () => {
  // A group that is not a duplicate is the common case for visual detection: 51 such
  // groups took 51 review dialogs before, one per group.
  it("dismisses one group from its card menu, without opening the review", async () => {
    await render();
    const cardMenus = Array.from(container.querySelectorAll<HTMLButtonElement>("button[aria-haspopup=menu]")).filter(
      target => !target.textContent
    );
    await click(rendered(cardMenus[0], "the first card menu"));
    await click(button("Not duplicates"));

    expect(stubs.dismissDuplicate).toHaveBeenCalledTimes(1);
    expect(stubs.dismissDuplicate).toHaveBeenCalledWith("a");
    // The dialog stayed shut: the group was not opened.
    expect(container.textContent).not.toContain(i18n.t("duplicates.review"));
  });

  it("dismisses every selected group at once and clears the selection", async () => {
    await render();
    await click(selectAll());
    expect(container.textContent).toContain("2 selected");

    await click(button("Not duplicates"));

    expect(stubs.dismissDuplicate.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    expect(container.textContent).not.toContain("2 selected");
  });

  // Resolving the selection keeps the server's pick in each group (1.6.0.37); it
  // trashes photos, so it asks first.
  it("resolves the selection once confirmed, then clears it", async () => {
    await render();
    await click(selectAll());
    await click(button("Resolve selected"));

    expect(stubs.autoResolve).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Resolve 2 duplicate groups?");

    // The bar's button and the dialog's say the same thing: pick the dialog's.
    const dialog = defined(document.body.querySelector('[role="dialog"]'));
    const confirmButton = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find(
      candidate => candidate.textContent === "Resolve selected"
    );
    await click(defined(confirmButton));
    expect(stubs.autoResolve).toHaveBeenCalledTimes(1);
    expect(defined(stubs.autoResolve.mock.calls[0])[0]).toEqual({ ids: ["a", "b"] });
  });
});

describe("the selection", () => {
  it("is dropped when moving to another page", async () => {
    await render();
    await click(selectAll());
    expect(container.textContent).toContain("2 selected");

    await click(button("2"));
    expect(container.textContent).not.toContain("2 selected");
    expect(selectAll().checked).toBe(false);
    expect(selectAll().indeterminate).toBe(false);
  });
});

describe("the empty state", () => {
  it("asks to run detection when nothing was ever found", async () => {
    stubs.pages = {};
    stubs.numPages = 1;
    stubs.stats = { total_duplicates: 0, pending_duplicates: 0, resolved_duplicates: 0, dismissed_duplicates: 0 };
    await render();

    expect(container.textContent).toContain(i18n.t("duplicates.empty"));
    expect(container.textContent).not.toContain(i18n.t("duplicates.nopending"));
    // Nothing to select
    expect(container.textContent).not.toContain("Select all");
  });

  it("says everything was reviewed when only reviewed groups are left", async () => {
    stubs.pages = {};
    stubs.numPages = 1;
    stubs.stats = { total_duplicates: 3, pending_duplicates: 0, resolved_duplicates: 3, dismissed_duplicates: 0 };
    await render();

    expect(container.textContent).toContain(i18n.t("duplicates.nopending"));
  });
});

describe("a page that is gone", () => {
  it("steps back to the page before it", async () => {
    await render();
    await click(button("2"));
    expect(stubs.requested.at(-1)).toBe(2);

    // The last groups of page 2 were resolved: the server answers it with a 404.
    delete stubs.pages[2];
    stubs.numPages = 1;
    await render();

    expect(stubs.requested.at(-1)).toBe(1);
  });
});
