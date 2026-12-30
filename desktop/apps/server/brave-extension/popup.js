import { site, grants, browserAccess } from "./shared.js";

const el = (selector) => document.querySelector(selector);
const code = el("#code");
const status = el("#status");
const form = el("form");
const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
const origin = tab?.incognito ? null : site(tab?.url);

function showConnection(connectedAt) {
  const online = Number.isFinite(connectedAt) && Math.abs(Date.now() - connectedAt) < 30000;
  status.classList.toggle("online", online);
  status.textContent = online ? "Connected" : "Waiting for desktop";
}

async function render(state) {
  const persistent = (await chrome.storage.local.get("allChats")).allChats === true;
  el("#always").hidden = persistent || !!tab?.incognito;
  if (persistent) {
    form.hidden = true;
    el("section").hidden = true;
    el("#origin").textContent = "All chats · All regular tabs";
    el("#stopAll").hidden = false;
    el("#stopAll").onclick = () => change(el("#stopAll"), { type: "revokeAlways" });
    el("#summary").textContent =
      "Access stays on after restart. Private windows and protected pages are excluded.";
    if (await chrome.permissions.contains(browserAccess)) {
      const tabs = await chrome.tabs.query({ windowType: "normal" });
      const count = tabs.filter((t) => !t.incognito && !t.pendingUrl && site(t.url)).length;
      el("#summary").textContent =
        count +
        (count === 1 ? " regular tab available. " : " regular tabs available. ") +
        "Chats can open new tabs. Access stays on after restart. Private windows and protected pages are excluded.";
    } else {
      el("#summary").textContent = "Brave site permission is off. Stop access and allow it again.";
    }
    return;
  }
  const shared = grants(state);
  const current = shared.find((entry) => entry.tabId === tab?.id);
  const wide = state.browserChat;
  el("#origin").textContent = wide ? "All web tabs" : (origin ?? "Browser access");
  el("#summary").textContent = wide
    ? "Chat " + wide + " can control all regular web tabs until you stop sharing or quit Brave."
    : current
      ? "Sharing with chat " + current.thread + ". Stop individual shares to allow all tabs."
      : origin
        ? "Share this tab only, or allow control of all web tabs."
        : "To share just this tab, first open a regular web page.";
  el("#stopAll").hidden = !wide;
  el("#stopAll").onclick = () => change(el("#stopAll"), { type: "revokeAll", thread: wide });
  el("#share").hidden = !origin;
  el("#allTabs").hidden = shared.length > 0;
  el("#scope").textContent =
    shared.length > 0
      ? "Stop individual shares to allow all tabs."
      : "One chat can read, control, open and close current and future web tabs until you stop it or quit Brave. Private windows and browser settings stay off limits.";
  form.hidden = Boolean(current || wide || tab?.incognito);
  el("section").hidden = shared.length === 0;
  const list = el("ul");
  list.replaceChildren();
  for (const entry of shared) {
    const row = document.createElement("li");
    const siteName = document.createElement("div");
    siteName.textContent = entry.origin;
    const detail = document.createElement("small");
    const label = entry.tabId === tab?.id ? "This tab" : "Tab " + entry.tabId;
    detail.textContent = label + " · " + entry.thread;
    siteName.append(detail);
    const stop = document.createElement("button");
    stop.textContent = "Stop";
    stop.setAttribute("aria-label", "Stop sharing " + label + " with " + entry.thread);
    stop.onclick = () => change(stop, { type: "revoke", ...entry });
    row.append(siteName, stop);
    list.append(row);
  }
}

async function change(button, message) {
  button.disabled = true;
  el("#error").textContent = "";
  try {
    if (
      (message.type === "shareAll" || message.type === "shareAlways") &&
      !(await chrome.permissions.request(browserAccess))
    ) {
      el("#error").textContent = "Browser access wasn’t granted. You can still share a single tab.";
      return;
    }
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) el("#error").textContent = reply?.error || "Please reopen the extension.";
    await render(await chrome.storage.session.get(null));
  } catch {
    el("#error").textContent = "Please reopen the extension and try again.";
  } finally {
    button.disabled = false;
  }
}

el("#allowAlways").onclick = () => change(el("#allowAlways"), { type: "shareAlways" });
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.allChats) void chrome.storage.session.get(null).then(render);
});
el("#allTabs").onclick = () => {
  if (form.reportValidity()) {
    void change(el("#allTabs"), { type: "shareAll", thread: code.value.trim().toUpperCase() });
  }
};
form.onsubmit = (event) => {
  event.preventDefault();
  if (!origin || form.hidden) return;
  void change(el("#share"), {
    type: "share",
    thread: code.value.trim().toUpperCase(),
    tabId: tab.id,
    origin,
  });
};
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.suggestion && !code.value && changes.suggestion.newValue?.until > Date.now()) {
    code.value = changes.suggestion.newValue.code;
  }
  if (changes.connectedAt) showConnection(changes.connectedAt.newValue);
  if (changes.browserChat || Object.keys(changes).some((key) => key.startsWith("share:"))) {
    void chrome.storage.session.get(null).then(render);
  }
});
const initial = await chrome.storage.session.get(null);
code.value = initial.suggestion?.until > Date.now() ? initial.suggestion.code : "";
await render(initial);
showConnection(initial.connectedAt);
if (!form.hidden) code.select();
setInterval(
  async () => showConnection((await chrome.storage.session.get("connectedAt")).connectedAt),
  5000,
);
