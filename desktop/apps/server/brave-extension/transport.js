import { pairing } from "./local.js";

const encoder = new TextEncoder();
const key = crypto.subtle.importKey(
  "raw",
  Uint8Array.from(atob(pairing), (c) => c.charCodeAt(0)),
  "AES-GCM",
  false,
  ["encrypt", "decrypt"],
);
async function exchange(reply) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({ ...reply, at: Date.now() }));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode("poll") },
    await key,
    payload,
  );
  const response = await fetch("http://127.0.0.1:47863/v1", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/octet-stream" },
    body: new Blob([iv, encrypted]),
    signal: AbortSignal.timeout(22000),
  });
  if (!response.ok) throw Error("Offline");
  const data = new Uint8Array(await response.arrayBuffer());
  const decoded = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12), additionalData: iv },
    await key,
    data.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(decoded));
}

export function start(handle, allChatsEnabled) {
  let running = false;
  async function connect() {
    if (running) return;
    running = true;
    try {
      let reply = {};
      for (;;) {
        const job = await exchange({ ...reply, allChats: await allChatsEnabled() });
        await chrome.storage.session.set({ connectedAt: Date.now(), suggestion: job.suggestion });
        reply = {};
        if (!job.id) continue;
        try {
          const data = await handle(job.command);
          let result = JSON.stringify(data);
          if (result.length > 60000 && Array.isArray(data.tabs)) {
            const tabs = data.tabs.map(({ tabId, origin }) => ({ tabId, origin }));
            result = JSON.stringify({ tabs, canOpen: data.canOpen });
            if (result.length > 60000) {
              result = JSON.stringify({
                tabIds: tabs.map((tab) => tab.tabId),
                canOpen: data.canOpen,
              });
            }
          }
          if (result.length > 60000) throw Error("Too much page content. Narrow the request.");
          reply = { id: job.id, result };
        } catch (error) {
          reply = { id: job.id, result: String(error.message ?? "Tab unavailable").slice(0, 300) };
        }
      }
    } catch {
      await chrome.storage.session.set({ connectedAt: 0 });
      // Reconnect only. Never repeat a page action whose result was lost.
      setTimeout(connect, 5000);
    } finally {
      running = false;
    }
  }
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "reconnect") void connect();
  });
  chrome.runtime.onStartup.addListener(connect);
  chrome.runtime.onConnect.addListener(connect);
  void chrome.alarms.create("reconnect", { periodInMinutes: 0.5 });
  void connect();
}
