import { createMemoryHistory } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { hasSystemBack, registerPhoneBack } from "./phoneBack";

function setup(params: object, pathname = "/env/thread-b") {
  const history = createMemoryHistory({ initialEntries: ["/env/thread-a", pathname] });
  let blocker!: Parameters<typeof history.block>[0];
  history.block = (next) => {
    blocker = next;
    return () => {};
  };
  const push = vi.spyOn(history, "push").mockImplementation(() => {});
  const location = { pathname, href: pathname, state: { __TSR_index: 1 } };
  const state = { location, matches: [{ params }] };
  const sidebar = { mobile: true, open: false };
  const dispose = registerPhoneBack({ history, state } as never, {
    isMobile: () => sidebar.mobile,
    isOpen: () => sidebar.open,
    setOpen: (open) => {
      sidebar.open = open;
    },
  });
  const back = (action = "BACK") => blocker.blockerFn({ action } as never);
  return { back, blocker: () => blocker, sidebar, push, location, [Symbol.dispose]: dispose };
}
const CHAT = { environmentId: "env", threadId: "thread-b" };

it("shows the chat list and returns to the same chat instead of the one opened before", async () => {
  using app = setup(CHAT);
  expect(await app.back()).toBe(true);
  expect(app.sidebar.open).toBe(true);
  expect(await app.back()).toBe(true);
  expect(app.sidebar.open).toBe(false);
  expect(app.blocker().enableBeforeUnload).toBe(false);
  expect(await app.back("PUSH")).toBe(false);
  app.sidebar.mobile = false;
  expect(await app.back()).toBe(false);
});

it("closes an open menu before anything else", async () => {
  using app = setup(CHAT);
  const menu = document.createElement("div");
  menu.dataset.slot = "menu-popup";
  menu.dataset.open = "";
  menu.textContent = "menu";
  const keys: string[] = [];
  menu.addEventListener("keydown", (event) => keys.push(event.key));
  document.body.append(menu);
  try {
    expect(await app.back()).toBe(true);
    expect(keys).toEqual(["Escape"]);
    expect(app.sidebar.open).toBe(false);
  } finally {
    menu.remove();
  }
});

it("leaves Settings through history, even though it is drawn as a dialog", async () => {
  using app = setup({}, "/settings/general");
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.textContent = "Settings";
  document.body.append(dialog);
  try {
    expect(await app.back()).toBe(false);
  } finally {
    dialog.remove();
  }
});

it("keeps the first chat from being left by a back gesture", () => {
  using app = setup(CHAT);
  window.dispatchEvent(new PointerEvent("pointerup"));
  expect(app.push).not.toHaveBeenCalled();
  app.location.state.__TSR_index = 0;
  window.dispatchEvent(new PointerEvent("pointerup"));
  expect(app.push).toHaveBeenCalledExactlyOnceWith("/env/thread-b");
});

it("applies to the Android app and the installed app, not a browser tab", () => {
  const view = (userAgent: string, standalone = false) =>
    ({
      navigator: { userAgent },
      matchMedia: (query: string) => ({ matches: query.includes("coarse") || standalone }),
    }) as unknown as Window;
  const phone = "Mozilla/5.0 (Linux; Android 16; SM-S928U";
  expect(hasSystemBack(view(`${phone}; wv) AppleWebKit/537.36`))).toBe(true);
  expect(hasSystemBack(view(`${phone}) AppleWebKit/537.36`))).toBe(false);
  expect(hasSystemBack(view(`${phone}) AppleWebKit/537.36`, true))).toBe(true);
});
