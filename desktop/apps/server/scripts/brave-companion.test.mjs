import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import * as shared from "../brave-extension/shared.js";

// Drive the extension through its popup, lifecycle and transport callbacks, without a real profile.
const worker = new Script(
  readFileSync(new URL("../brave-extension/worker.js", import.meta.url), "utf8").replace(
    /^import .*;$/gm,
    "",
  ),
  { filename: "worker.js" },
);
const first = "0123ABCD";
const second = "DEADBEEF";
const url = "https://example.org/";

function storage() {
  const values = {};
  return {
    get: async (key) => (key == null ? { ...values } : { [key]: values[key] }),
    set: async (entries) => Object.assign(values, entries),
    remove: async (keys) => [keys].flat().forEach((key) => delete values[key]),
  };
}

function companion() {
  const local = storage();
  const tabs = new Map();
  const injections = [];
  const windows = [{ id: 1 }];
  let granted = false;
  let handle;
  let status;
  let nextId = 100;
  const event = () => ({
    addListener(fn) {
      this.fire = fn;
    },
  });
  const runtime = {
    id: "test",
    getURL: (file) => "chrome-extension://test/" + file,
    onMessage: event(),
    onStartup: event(),
    onInstalled: event(),
  };
  const permissions = {
    contains: async () => granted,
    remove: async () => {
      granted = false;
    },
    onRemoved: event(),
  };
  function load() {
    const chrome = {
      runtime,
      permissions,
      storage: { local, session: storage() },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
      windows: { getLastFocused: async () => windows[0], getAll: async () => windows },
      tabs: {
        onRemoved: event(),
        onReplaced: event(),
        onUpdated: event(),
        get: async (id) => tabs.get(id),
        query: async () => [...tabs.values()],
        create: async (input) => {
          const tab = { ...input, id: nextId++ };
          tabs.set(tab.id, tab);
          return tab;
        },
        remove: async (id) => tabs.delete(id),
      },
      scripting: {
        async executeScript({ target, args }) {
          injections.push({ id: target.tabId, action: args[1].action });
          return [{ result: { clicked: true } }];
        },
      },
    };
    worker.runInNewContext({
      ...shared,
      chrome,
      URL,
      interact() {},
      start(fn, access) {
        handle = fn;
        status = access;
      },
    });
  }
  load();
  return {
    tabs,
    local,
    injections,
    windows,
    status: () => status(),
    grant() {
      granted = true;
    },
    restart() {
      load();
      runtime.onStartup.fire();
    },
    revoke() {
      granted = false;
      permissions.onRemoved.fire(shared.browserAccess);
    },
    popup: (type, thread) =>
      new Promise((resolve) => {
        const sender = { id: runtime.id, url: runtime.getURL("popup.html") };
        assert.equal(runtime.onMessage.fire({ type, thread }, sender, resolve), true);
      }),
    send: (thread, action, args = {}) => handle({ thread, action, ...args }),
  };
}

test("all chats can open from an empty list and reuse a tab after a browser restart", async () => {
  const c = companion();
  c.grant();
  assert.equal(await c.status(), false);
  assert.equal((await c.send(first, "list")).canOpen, false);
  assert.equal((await c.popup("shareAlways")).ok, true);
  assert.equal((await c.local.get("allChats")).allChats, true);
  const empty = await c.send(first, "list");
  assert.equal(empty.canOpen, true);
  assert.equal(empty.tabs.length, 0);
  const { tabId } = await c.send(first, "open", { url });
  assert.equal(c.tabs.get(tabId).url, url);
  c.restart();
  assert.equal(await c.status(), true);
  assert.equal((await c.send(second, "list")).tabs[0].tabId, tabId);
  await c.send(second, "click", { tabId, selector: "e12345678-1" });
  assert.deepEqual(c.injections, [{ id: tabId, action: "click" }]);
  c.tabs.set(1, { id: 1, windowId: 1, url: "brave://newtab/", active: true });
  await c.send(second, "close", { tabId });
  assert.deepEqual([...c.tabs.keys()], [1]);
});

test("private windows, browser pages and the web store remain excluded", async () => {
  const c = companion();
  c.grant();
  assert.equal((await c.popup("shareAlways")).ok, true);
  c.tabs.set(1, { id: 1, url, incognito: true });
  c.tabs.set(2, { id: 2, url: "brave://settings/" });
  c.tabs.set(3, { id: 3, url: "https://chromewebstore.google.com/" });
  assert.equal((await c.send(first, "list")).tabs.length, 0);
  for (const tabId of c.tabs.keys()) await assert.rejects(c.send(second, "click", { tabId }));
  assert.equal(c.injections.length, 0);
  await assert.rejects(c.send(second, "open", { url: "brave://settings/" }));
  c.windows.unshift({ id: 2, incognito: true });
  const { tabId } = await c.send(first, "open", { url });
  assert.equal(c.tabs.get(tabId).windowId, 1);
  c.windows.pop();
  await assert.rejects(c.send(first, "open", { url }));
});

test("both Stop and browser permission loss clear the persistent grant", async () => {
  for (const source of ["popup", "permission"]) {
    const c = companion();
    assert.equal((await c.popup("shareAlways")).ok, false);
    c.grant();
    assert.equal((await c.popup("shareAlways")).ok, true);
    if (source === "permission") c.revoke();
    else assert.equal((await c.popup("revokeAlways")).ok, true);
    assert.equal(await c.status(), false);
    await assert.rejects(c.send(second, "open", { url }));
    assert.notEqual((await c.local.get("allChats")).allChats, true);
    c.grant();
    await assert.rejects(c.send(first, "open", { url }));
  }
});

test("a one-chat grant never leaks into another chat or a new browser session", async () => {
  const c = companion();
  c.grant();
  assert.equal((await c.popup("shareAll", first)).ok, true);
  await c.send(first, "open", { url });
  assert.equal(await c.status(), false);
  assert.equal((await c.send(second, "list")).tabs.length, 0);
  await assert.rejects(c.send(second, "open", { url }));
  c.restart();
  await assert.rejects(c.send(first, "open", { url }));
});
