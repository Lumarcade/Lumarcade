import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { parseInstant } from "../../util/dateUtils";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { pointTime, RecoveryPanel } from "./RecoveryPanel";

const { get, post } = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown>>(),
  post: vi.fn<(path: string, data: unknown) => Promise<unknown>>(),
}));
vi.mock("../../api_client/api", () => ({ quietApiClient: { get }, apiClient: { post } }));

it("uses saved remote points and requires a separate impact confirmation", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const point = "daily-20261012T122300000000Z-0123456789abcdef.lpa";
  expect(pointTime(point)).toBe(parseInstant("2026-10-12T12:23:00Z").toJSDate().toLocaleString());
  get.mockResolvedValue({ enabled: true, keep: 4, target: "", points: [], state: { sync: "offline" } });
  post.mockResolvedValue({ points: [point] });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <MantineProvider env="test">
        <RecoveryPanel />
      </MantineProvider>
    )
  );
  const click = (key: "remote" | "review" | "confirm" | "cancel") =>
    act(async () => {
      const button = [...container.querySelectorAll("button")].find(
        item => item.textContent === i18n.t(`recovery.${key}` as const)
      );
      expect(button).toBeDefined();
      button?.click();
    });
  expect(container.textContent).toContain(i18n.t("recovery.offline"));
  await click("remote");
  const select = container.querySelector("select");
  if (!select) throw new Error("missing selector");
  await act(async () => {
    select.value = point;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("review");
  await click("cancel");
  await click("review");
  expect(post).toHaveBeenCalledTimes(1);
  await click("confirm");
  expect(post).toHaveBeenLastCalledWith("/db-backup/recovery/", {
    action: "restore",
    source: "remote",
    point,
    confirm: true,
  });
  expect(container.textContent).toContain(i18n.t("recovery.restarting"));
  await act(async () => root.unmount());
});
