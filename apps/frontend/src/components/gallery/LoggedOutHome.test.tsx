import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { writeOpenKey } from "../../util/storage";
import { LoggedOutHome } from "./LoggedOutHome";

const state = vi.hoisted(() => ({ pending: false }));

vi.mock("@tanstack/react-router", () => ({ Navigate: ({ to }: { to: string }) => <p>{to}</p> }));
vi.mock("../../api_client/settings/hooks", () => ({
  useGetSettingsQuery: () => ({ data: state.pending ? undefined : { public_gallery: "everyone" }, isPending: state.pending }),
}));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  sessionStorage.clear();
  state.pending = false;
});

function home(): string | null {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<LoggedOutHome redirect="/" />));
  const { textContent } = container;
  act(() => root.unmount());
  return textContent;
}

it("shows visitors the public gallery", () => {
  expect(home()).toBe("/public");
});

it("shows the owner's window the owner's photos", () => {
  writeOpenKey("a.good.key");

  expect(home()).toBe("/login");
});

it("redirects to login while site settings are pending", () => {
  state.pending = true;
  expect(home()).toBe("/login");
});
