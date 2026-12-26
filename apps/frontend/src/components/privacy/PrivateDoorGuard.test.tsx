import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { defined } from "../../util/defined.test-utils";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { PrivateDoorGuard } from "./PrivateDoorGuard";

const fetchStatus = vi.hoisted(() => vi.fn<() => Promise<{ unlocked: boolean }>>());
vi.mock("../../api_client/vault", () => ({ fetchPrivateDoorStatus: fetchStatus }));

let root: Root;
const meta = document.createElement("meta");
meta.name = "lumarcade-private-door";
meta.content = "1";
const dialog = () => defined(document.querySelector("dialog"));
const send = async (type: string) =>
  act(async () => {
    window.dispatchEvent(new Event(type));
  });

beforeAll(async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  fetchStatus.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  meta.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function mount(privateDoor = true) {
  if (privateDoor) document.head.appendChild(meta);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MantineProvider env="test">
          <PrivateDoorGuard>
            <div />
          </PrivateDoorGuard>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
}

it("covers synchronously, ignores stale grants and stays covered until a retry succeeds", async () => {
  await mount();
  let grant!: () => void;
  fetchStatus
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          grant = () => resolve({ unlocked: true });
        })
    )
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ unlocked: true });
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
    expect(dialog().open).toBe(true);
  });
  await send("focus");
  await send("pagehide");
  await act(async () => grant());
  expect(dialog().open).toBe(true);
  await send("pageshow");
  expect(dialog().open).toBe(true);
  const retry = defined(dialog().querySelector("button"));
  expect(retry.textContent).toBe(i18n.t("doorGuard.retry"));
  await act(async () => retry.click());
  expect(dialog().open).toBe(false);
});

it("keeps an expired grant covered and offers unlocking", async () => {
  await mount();
  fetchStatus.mockResolvedValue({ unlocked: false });
  const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await send("focus");
  expect(fetchStatus).not.toHaveBeenCalled();
  state.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(dialog().open).toBe(true);
  expect(dialog().querySelector("button")?.textContent).toBe(i18n.t("doorGuard.unlock"));
});

it("allows retry after a stalled verification", async () => {
  vi.useFakeTimers();
  await mount();
  fetchStatus.mockReturnValue(new Promise(() => {}));
  await send("blur");
  await send("focus");
  await act(async () => {
    vi.advanceTimersByTime(10000);
  });
  expect(dialog().open).toBe(true);
  expect(dialog().querySelector("button")?.textContent).toBe(i18n.t("doorGuard.retry"));
});

it("leaves the library alone", async () => {
  await mount(false);
  await send("blur");
  await send("focus");
  expect(document.querySelector("dialog")).toBeNull();
  expect(fetchStatus).not.toHaveBeenCalled();
});
