import { start } from "./transport.js";
import { site, grants, browserAccess } from "./shared.js";
import { interact } from "./interact.js";

const storage = chrome.storage.session;
const key = (tabId) => "share:" + tabId;
const validCode = (code) => typeof code === "string" && /^[0-9A-F]{8}$/.test(code);

// Serialize revocation and use so an in-flight operation can never silently switch chats.
let pending = Promise.resolve();
function enqueue(job) {
  const result = pending.then(job);
  pending = result.catch(() => {});
  return result;
}

async function revoke(tabId) {
  await storage.remove(key(tabId));
  await chrome.action.setBadgeText({ tabId, text: null }).catch(() => {});
}

async function getTab(tabId) {
  return chrome.tabs.get(tabId).catch(() => null);
}

const allChatsEnabled = async () => (await chrome.storage.local.get("allChats")).allChats === true;

async function showBrowserBadge() {
  await chrome.action.setBadgeBackgroundColor({ color: "#815A1C" });
  await chrome.action.setBadgeText({ text: "ALL" });
}

async function stopBrowser() {
  await chrome.storage.local.remove("allChats");
  await storage.remove("browserChat");
  await chrome.action.setBadgeText({ text: "" });
  await chrome.permissions.remove(browserAccess);
}

async function reconcileBrowser() {
  const { browserChat } = await storage.get("browserChat");
  const persistent = await allChatsEnabled();
  const permitted = await chrome.permissions.contains(browserAccess);
  if ((browserChat || persistent) && permitted) return showBrowserBadge();
  if (browserChat || persistent || permitted) await stopBrowser();
}

chrome.runtime.onStartup.addListener(() => void enqueue(reconcileBrowser));
chrome.runtime.onInstalled.addListener(() => void enqueue(reconcileBrowser));
chrome.permissions.onRemoved.addListener(() => void enqueue(reconcileBrowser));

async function changeGrant({ type, thread, tabId, origin }) {
  const state = await storage.get(null);
  const persistent = await allChatsEnabled();
  if (type === "revokeAlways" && persistent) return stopBrowser();
  if (persistent) throw new Error("Stop all-chat access before switching modes.");
  if (type === "shareAlways") {
    if (!(await chrome.permissions.contains(browserAccess)))
      throw new Error("Allow access in Brave to continue.");
    for (const grant of grants(state)) await revoke(grant.tabId);
    await storage.remove("browserChat");
    await showBrowserBadge();
    await chrome.storage.local.set({ allChats: true });
    return;
  }
  if (type === "revokeAll") {
    if (!state.browserChat || state.browserChat !== thread)
      throw new Error("Sharing changed. Reopen the extension.");
    await stopBrowser();
    return;
  }
  if (state.browserChat) throw new Error("Stop browser access before switching chats.");
  if (type === "shareAll") {
    try {
      if (!validCode(thread) || grants(state).length)
        throw new Error("Stop individual shares first and check the chat code.");
      if (!(await chrome.permissions.contains(browserAccess)))
        throw new Error("Allow access in Brave to continue.");
      await showBrowserBadge();
      await storage.set({ browserChat: thread });
      return;
    } catch (error) {
      await stopBrowser();
      throw error;
    }
  }
  if (
    !Number.isSafeInteger(tabId) ||
    tabId < 0 ||
    !validCode(thread) ||
    !origin ||
    site(origin) !== origin
  ) {
    throw new Error("Choose a regular web page and enter the eight-character code.");
  }
  const name = key(tabId);
  const current = (await storage.get(name))[name];
  if (current && (current.thread !== thread || current.origin !== origin)) {
    throw new Error("Sharing changed. Check the tab and try again.");
  }
  if (type === "revoke") {
    await revoke(tabId);
    return;
  }
  const tab = await getTab(tabId);
  if (
    type !== "share" ||
    !tab?.active ||
    tab.incognito ||
    site(tab.url) !== origin ||
    tab.pendingUrl
  ) {
    throw new Error("Open the page again and click the extension once it finishes loading.");
  }
  try {
    const [check] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => location.origin,
    });
    if (check?.result !== origin) throw new Error();
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#15694D" });
    await chrome.action.setBadgeText({ tabId, text: "ON" });
    await storage.set({ [name]: { thread, tabId, origin } });
  } catch {
    await revoke(tabId);
    throw new Error("Brave blocked access to this page. Choose another tab.");
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return;
  enqueue(() => changeGrant(message)).then(
    () => respond({ ok: true }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => void enqueue(() => storage.remove(key(tabId))));
chrome.tabs.onReplaced.addListener((_, oldId) => void enqueue(() => storage.remove(key(oldId))));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.url && change.status !== "loading" && change.status !== "complete") return;
  const origin = site(change.url ?? tab.url);
  void enqueue(async () => {
    const grant = (await storage.get(key(tabId)))[key(tabId)];
    if (grant && grant.origin !== origin) await revoke(tabId);
  });
});

function describe(tab) {
  const title = (tab.title ?? "")
    .slice(0, 120)
    .replace(/https?:\/\/\S+|[A-Za-z0-9_-]{28,}/gi, "[redacted]");
  return { tabId: tab.id, origin: site(tab.url), title };
}

function webTab(tab) {
  return (
    tab &&
    Number.isSafeInteger(tab.id) &&
    tab.id >= 0 &&
    !tab.incognito &&
    !tab.pendingUrl &&
    site(tab.url)
  );
}

const management = ["open", "navigate", "activate", "close"];

async function handleBrowser(request) {
  const { action, tabId, url } = request;
  if (!(await chrome.permissions.contains(browserAccess))) {
    await stopBrowser();
    throw new Error("Brave permissions changed. Allow browser access again.");
  }
  if (
    (action === "open" || action === "navigate") &&
    (typeof url !== "string" || url.length > 8192 || !site(url))
  ) {
    throw new Error("Choose an HTTP or HTTPS web address without credentials.");
  }
  if (action === "open") {
    if (tabId !== undefined) throw new Error("Open takes a URL only.");
    let window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    if (!window || window.incognito || window.id < 0) {
      const normal = await chrome.windows.getAll({ windowTypes: ["normal"] });
      window = normal.find((item) => !item.incognito && item.id >= 0);
      if (!window) throw new Error("Open a regular Brave window.");
    }
    const created = await chrome.tabs.create({
      windowId: window.id,
      url: new URL(url).href,
      active: true,
    });
    return { tabId: created.id, origin: site(url), opened: true };
  }
  const tabs = await chrome.tabs.query({ windowType: "normal" });
  const allowed = tabs.filter(webTab);
  if (action === "list") return { tabs: allowed.map(describe), canOpen: true };
  if (tabId === undefined && !management.includes(action) && allowed.length === 1)
    return describe(allowed[0]);
  const selected = allowed.find((tab) => tab.id === tabId);
  if (!selected) throw new Error("Choose a regular web tab by its explicit tabId from list.");
  // Recheck the target and its siblings together. A tab may have moved since the first query.
  const siblings =
    action === "close"
      ? await chrome.tabs.query({ windowId: selected.windowId, windowType: "normal" })
      : null;
  if (
    siblings &&
    !siblings.some(
      (other) =>
        other.id !== tabId &&
        other.windowId === selected.windowId &&
        !other.incognito &&
        !other.hidden &&
        (other.active || (other.groupId ?? -1) === -1),
    )
  ) {
    throw new Error("Leave at least one visible tab in the window.");
  }
  const current = siblings ? siblings.find((tab) => tab.id === tabId) : await getTab(tabId);
  if (!webTab(current) || current.url !== selected.url || current.windowId !== selected.windowId) {
    throw new Error("Tab changed. Check the list before trying again.");
  }
  if (action === "close") {
    await chrome.tabs.remove(tabId);
    return { tabId, closed: true };
  }
  if (action === "navigate") {
    await chrome.tabs.update(tabId, { url: new URL(url).href });
    return { tabId, origin: site(url), navigating: true };
  }
  if (action === "activate") {
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(current.windowId, { focused: true });
    return { tabId, activated: true };
  }
  return describe(current);
}

async function handle(request) {
  if (!validCode(request.thread)) throw new Error("Invalid chat code.");
  const state = await storage.get(null);
  const persistent = await allChatsEnabled();
  if (persistent || (state.browserChat === request.thread && !grants(state).length)) {
    const result = await handleBrowser(request).catch((error) => {
      if (
        /^(open|close|navigate|activate)$/.test(request.action) &&
        error.message?.includes("://")
      ) {
        throw new Error("Brave could not complete that tab action. Check list before retrying.");
      }
      throw error;
    });
    if (request.action === "list" || management.includes(request.action)) return result;
    return inject(result, request, false);
  }
  if (management.includes(request.action))
    throw new Error(
      "In Stratacode for Brave, choose Allow all chats once or allow all web tabs for this chat.",
    );
  const shared = grants(state).filter((grant) => grant.thread === request.thread);
  const available = [];
  for (const { tabId, origin } of shared) {
    const tab = await getTab(tabId);
    if (tab?.incognito || site(tab?.url) !== origin) {
      await revoke(tabId);
    } else if (!tab.pendingUrl) {
      available.push(describe(tab));
    }
  }
  if (request.action === "list")
    return {
      tabs: available,
      canOpen: false,
      ...(available.length
        ? {}
        : {
            help: "In Stratacode for Brave, choose Allow all chats once for persistent control. No chat code needed.",
          }),
    };
  if (request.tabId === undefined && available.length > 1) {
    throw new Error("Choose a shared tabId from the list.");
  }
  const target =
    request.tabId === undefined
      ? available[0]
      : available.find(({ tabId }) => request.tabId === tabId);
  if (!target) throw new Error("Share this tab with the chat from the Stratacode extension.");
  return inject(target, request, true);
}

async function inject({ tabId, origin }, request, single) {
  const [injection] = await chrome.scripting
    .executeScript({
      target: { tabId },
      world: "ISOLATED",
      func: interact,
      args: [origin, request],
    })
    .catch(() => []);
  if (!injection?.result || injection.result.revoke) {
    if (single) await revoke(tabId);
    throw new Error(
      single
        ? "Access expired. Share the tab again before continuing."
        : "Tab changed or blocked. Check the tab list.",
    );
  }
  if (injection.result.error) throw new Error(injection.result.error);
  return { tabId, origin, ...injection.result };
}

start(
  (request) => enqueue(() => handle(request)),
  async () => (await allChatsEnabled()) && (await chrome.permissions.contains(browserAccess)),
);
