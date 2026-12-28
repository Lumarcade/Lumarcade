import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { setUpMantineDom } from "../modals/confirmModal.test-utils";
import { qrSquares } from "../sharing/qrMatrix";
import { AccessCard } from "./AccessCard";

const data = vi.hoisted(() => ({
  watch: { enabled: true, mode: "live", folders: ["live", "periodic", "away"] },
  lan_urls: ["http://phone.test:8000/?ignore=1"],
  tunnel_urls: [],
}));
vi.mock("../../api_client/admin/hooks", () => ({ useAccessInfoQuery: () => ({ data }) }));
vi.mock("../../api_client/admin/hooks/useOptionalComponents", () => ({ useOptionalComponentsQuery: () => ({}) }));
vi.mock("./LibraryWatchSetting", () => ({ LibraryWatchSetting: () => null }));
vi.mock("./OptionalComponentModal", () => ({ OptionalComponentModal: () => null }));
it("encodes only the protected upload URL and excludes the private port", async () => {
  setUpMantineDom();
  await i18n.changeLanguage("en");
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async () =>
    act(async () =>
      root.render(
        <MantineProvider env="test">
          <AccessCard />
        </MantineProvider>
      )
    );
  await render();
  const url = "http://phone.test:8000/upload/backup";
  const mainOrigin = "http://phone.test:8000";
  expect(container.textContent).toContain(url);
  expect(
    [...container.querySelectorAll("svg[role=img] path")].some(
      path => path.getAttribute("d") === qrSquares(mainOrigin).path
    )
  ).toBe(true);
  expect(
    [...container.querySelectorAll("svg[role=img] path")].some(path => path.getAttribute("d") === qrSquares(url).path)
  ).toBe(true);
  for (const mode of ["live", "periodic", "away"] as const) {
    expect(container.textContent).toContain(i18n.t(`phoneSync.${mode}`));
  }
  expect(container.textContent).toContain(i18n.t("phoneSync.vivo"));
  expect(container.textContent).toContain(i18n.t("phoneSync.iphone"));
  await act(async () => {
    await i18n.changeLanguage("zh_Hans");
  });
  data.watch.mode = "missing";
  await render();
  expect(container.textContent).toContain(i18n.t("phoneSync.missing"));
  expect(container.textContent).toContain(i18n.t("phoneSync.iphone"));
  data.lan_urls = ["http://phone.test:8001/"];
  await render();
  expect(container.textContent).not.toContain("/upload/backup");
  const meta = document.createElement("meta");
  meta.name = "lumarcade-private-door";
  meta.content = "1";
  document.head.append(meta);
  try {
    await render();
    expect(container.textContent).not.toContain(i18n.t("phoneSync.title"));
  } finally {
    meta.remove();
    await act(async () => root.unmount());
  }
});
