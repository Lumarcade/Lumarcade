import { MantineProvider, Menu } from "@mantine/core";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { SHEET_QUERY } from "../../theme/menuTheme";
import { defined } from "../../util/defined.test-utils";
import { PeopleFilter } from "../album/PeopleFilter";
import { FacesFilterPopover } from "../facedashboard/FacesFilterPopover";
import { FACES_SEARCH_DEFAULTS } from "../facedashboard/facesTab";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { VaultToolbar } from "../vault/VaultToolbar";
import { HeaderActionsMenu } from "./HeaderActionsMenu";
import { FilterSortContext, ViewOptionsContext } from "./viewOptionsContext";

vi.mock("../album/ManagePersonGroupsModal", () => ({ ManagePersonGroupsModal: () => null }));
let root: Root;

beforeAll(async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MantineProvider env="test">
        <ViewOptionsContext value={<button type="button">Order</button>}>
          <HeaderActionsMenu label="More" />
        </ViewOptionsContext>
      </MantineProvider>
    )
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const dropdown = () => document.querySelector('[role="dialog"]');

async function open() {
  await act(async () => defined(document.querySelector("button")).click());
  expect(dropdown()).not.toBeNull();
}

it("closes the view options on a click beside them", async () => {
  await open();
  await act(async () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  expect(dropdown()).toBeNull();
});

it("closes the view options on Escape", async () => {
  await open();
  await act(async () =>
    defined(dropdown()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  );
  expect(dropdown()).toBeNull();
});

async function phoneRender(node: React.ReactNode) {
  const original = window.matchMedia;
  const spy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation(query => ({ ...original(query), matches: query === SHEET_QUERY }));
  try {
    await act(async () =>
      root.render(
        <MantineProvider env="test" key="phone">
          {node}
        </MantineProvider>
      )
    );
  } finally {
    spy.mockRestore();
  }
}

it("opens both sections in one sheet and only drags from its heading", async () => {
  await phoneRender(
    <FilterSortContext value={<span>Sort</span>}>
      <ViewOptionsContext value={<span>View</span>}>
        <HeaderActionsMenu label="Options" />
      </ViewOptionsContext>
    </FilterSortContext>
  );
  await open();
  const sheet = defined(dropdown());
  expect(sheet.textContent).toContain("Sort");
  expect(sheet.textContent).toContain("View");
  vi.spyOn(HTMLElement.prototype, "setPointerCapture").mockImplementation(() => {});
  const swipe = async (target: Element) =>
    act(async () => {
      for (const [name, y] of [
        ["pointerdown", 10],
        ["pointermove", 125],
        ["pointerup", 125],
      ] as const)
        target.dispatchEvent(new MouseEvent(name, { clientY: y, bubbles: true }));
    });
  await swipe(defined([...sheet.querySelectorAll("span")].find(el => el.textContent === "Sort")));
  expect(dropdown()).toBe(sheet);
  await swipe(defined(sheet.querySelector("h2")));
  expect(dropdown()).toBeNull();
});

it("keeps private actions behind a phone button and dismisses before upload", async () => {
  const upload = vi.fn<() => void>();
  const noop = () => {};
  await phoneRender(
    <VaultToolbar
      view="all"
      browseMode="grid"
      albums={[]}
      totalCount={0}
      trashCount={0}
      selectedAlbumTitle=""
      inTrash={false}
      roaming={false}
      canPlay={false}
      deletingAlbum={false}
      onView={noop}
      onBrowseMode={noop}
      onNewAlbum={noop}
      onUpload={upload}
      onToggleRoam={noop}
      onPlay={noop}
      onDeleteAlbum={noop}
      onChangePassphrase={noop}
    />
  );
  expect(document.body.textContent).not.toContain(i18n.t("vault.uploadFiles"));
  await open();
  await act(async () =>
    defined([...document.querySelectorAll("button")].find(el => el.textContent === i18n.t("vault.uploadFiles"))).click()
  );
  expect(upload).toHaveBeenCalledOnce();
  expect(dropdown()).toBeNull();
});

it("opens people filters in a sheet on phones", async () => {
  await phoneRender(<PeopleFilter value={{ hidden: false }} onChange={() => {}} />);
  await open();
  expect(dropdown()?.querySelector("h2")?.textContent).toBe(i18n.t("personalbum.filter"));
});

it("keeps desktop view options in a popover", async () => {
  await open();
  expect(dropdown()?.querySelector("h2")).toBeNull();
  expect(dropdown()?.textContent).toBe("Order");
});

it("runs an album action from the combined sheet", async () => {
  const action = vi.fn<() => void>();
  await phoneRender(
    <ViewOptionsContext value={<span>View</span>}>
      <HeaderActionsMenu label="More">
        <Menu.Item onClick={action}>Rename</Menu.Item>
      </HeaderActionsMenu>
    </ViewOptionsContext>
  );
  await open();
  await act(async () => defined(document.querySelector<HTMLElement>('[role="menuitem"]')).click());
  expect(action).toHaveBeenCalledOnce();
  expect(dropdown()).toBeNull();
});

it("opens the face confidence filter in a phone sheet", async () => {
  const noop = () => {};
  await phoneRender(
    <FacesFilterPopover
      {...FACES_SEARCH_DEFAULTS}
      onMethod={noop}
      onMinConfidence={noop}
      onGroup={noop}
      personGroups={[]}
      groupId={undefined}
      compact
    />
  );
  await open();
  expect(dropdown()?.querySelector("h2")?.textContent).toBe(i18n.t("facesdashboard.filter"));
  expect(dropdown()?.textContent).toContain(i18n.t("facesdashboard.minconfidence"));
});
