"use strict";
const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const node = (tag, text, className) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
};
const paths = {
  gear: "M10 2h4l.7 2.2 2 .9L19 4l2 2-1 2.4.8 2 2.2.6v3l-2.2.6-.8 2 1 2.4-2 2-2.3-1.1-2 .9L14 23h-4l-.7-2.2-2-.9L5 21l-2-2 1-2.4-.8-2L1 14v-3l2.2-.6.8-2L3 6l2-2 2.3 1.1 2-.9ZM15.5 12.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
  write: "M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M18 3a2.1 2.1 0 0 1 3 3L11 16l-4 1 1-4Z",
  bubble: "M21 11.5a9 8.5 0 0 1-13 7.7L3 21l1.5-5A9 8.5 0 1 1 21 11.5Z",
  group: "M3 8h13v12H3zM8 4h13v12",
  code: "m7 6-5 6 5 6m10-12 5 6-5 6M14 4l-4 16",
  up: "M12 20V4m-7 7 7-7 7 7",
  mic: "M8.5 6a3.5 3.5 0 1 1 7 0v5a3.5 3.5 0 0 1-7 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4",
  plus: "M12 5v14M5 12h14",
  external: "M14 4h6v6m0-6L10 14M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5",
  notes: "M5 3h14v18H5zM3 7h4M3 12h4M3 17h4M10 8h5M10 12h4",
  plug: "m9 4 1 4m5-5 1 4M6 9l13-3m-11 3 1 5a5 5 0 0 0 9-2l-1-5m-4 10v1a4 4 0 0 1-7 1",
  chart: "M3 3v17h18M8 16v-4m5 4V5m5 11V9",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6",
  keyboard: "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8",
  panel: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM9 4v16",
  chevron: "m9 6 6 6-6 6",
  db: "M20 6a8 3 0 1 1-16 0 8 3 0 1 1 16 0zm0 0v12a8 3 0 0 1-16 0V6m16 6a8 3 0 0 1-16 0",
  x: "M6 6l12 12M18 6 6 18",
  copy: "M9 9h11v12H9zM5 16H3V3h12v2",
  folder: "M4 5h6l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2 10h20",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  sliders: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0z",
  users: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0zM16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v2",
  test: "M9 3h6M10 3v7L4 19q-1 2 1 2h14q2 0 1-2l-6-9V3M7 15h10",
  route: "M7 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0zm-2 2v12M7 20a2 2 0 1 1-4 0 2 2 0 1 1 4 0zm-2-3c0-7 13 0 13-9V4m-4 4 4-4 4 4",
  reload: "M3 11a9 9 0 1 1 3 8M3 4v7h7",
  stop: "M6 6h12v12H6z",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0zM8 12l3 3 5-6",
  warning: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0zM12 8v5m0 3h.1",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0zM12 7v5l3 2"
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  const attrs = {viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true"};
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  return svg;
}
all("[data-icon]").forEach(el => el.replaceWith(icon(el.dataset.icon)));

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const titleCase = text => text[0].toUpperCase() + text.slice(1);
const basename = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
const active = status => ["planning", "verifying", "queued", "running"].includes(status);
const byId = id => snapshot.providers.find(p => p.id === id);
const paidWorkers = () => profile === "codex" && $("paid-workers").checked;
const paidAdvisor = () => profile === "codex" && $("paid-advisor").checked;
const mixed = () => paidWorkers() || paidAdvisor();
const prepaid = () => profile === "openrouter" || mixed();
const linkedTeam = config => config.provider === "codex" && [config.model,config.advisor,config.agent].some(id=>id?.startsWith("acp:"));
const reviewAccount = config => usesCredits(config) || linkedTeam(config);
const linkedFields = prefix => ["model","agent","advisor"].some(id=>$(prefix+id).value.trim().startsWith("acp:"));
const usesCredits = config => config.provider === "openrouter" || Boolean(config.worker_model || config.paid_advisor);
const usd = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD", maximumFractionDigits: 8});
const amount = value => !Number.isFinite(value) ? "Unknown" :
  value > 0 && value < 1e-8 ? "<$0.00000001" : usd.format(value);
function reportedCost(row) {
  const unknown = row.unknown_costs || 0;
  return amount(row.cost_usd) + (unknown ? " + " + unknown + " unknown" : "");
}
const tests = {strata:"Stratacode · UI syntax + offline engine tests", git: "git diff --check", cargo: "cargo test --offline -j 1", npm: "npm test",
  python: "python -m unittest", node: "node --test"};
const small = matchMedia("(max-width: 690px)");
const routes = new Map([["codex", ["gpt-6.2-sol", "gpt-6.3-astra", "auto"]]]);
const drafts = new Map();
let snapshot = {providers: [], runs: [], usage: [], spaces: [], chats: []};
let view = "chat", selected = null, current = null, profile = "", agentLimit = 4;
let timer, version = 0, online = false, busy = false, loadedProject = "", originalNote = "";

$("dictate").onclick = async event => {
  const field = $("chat-input");
  if (!event.isTrusted || field.disabled || field.readOnly || !field.getClientRects().length) return;
  field.focus({preventScroll:true});
  if (document.activeElement !== field || !document.hasFocus()) return;
  const button = $("dictate");
  button.disabled = true;
  try {
    await invoke("voice_typing");
  } catch (err) {
    error(err);
  } finally {
    setTimeout(() => { button.disabled = false; }, 650);
  }
};

function error(reason) {
  delete $("alerts").dataset.refresh;
  $("alerts").hidden = !reason;
  $("alerts").querySelector("span").textContent = reason ? String(reason) : "";
}
$("alerts").querySelector("button").onclick = () => error("");
function enable() {
  chatControls();
  window.promptQueue?.update();
  $("save").disabled = busy || !loadedProject || loadedProject !== $("notes-project").value.trim();
  for (const button of all("#retry button, #follow button, #handoff button[type=submit], #reuse, #cancel, #load-notes, [data-browse], #refresh, #router-card button, #router-models, #router-key")) {
    button.disabled = busy;
  }
}
async function action(fn) {
  if (busy) return;
  busy = true;
  enable();
  error("");
  try { await fn(); }
  catch (e) { error(e); }
  finally { busy = false; enable(); }
}

function sidebar(open) {
  $("rail").hidden = !open;
  $("mini-usage").hidden = open;
  $("toggle").setAttribute("aria-expanded", String(open));
}
sidebar(!small.matches);
small.onchange = () => sidebar(!small.matches);
$("toggle").onclick = () => sidebar($("rail").hidden);
function search(open) {
  if (open) sidebar(true);
  $("query").hidden = !open;
  $("search").setAttribute("aria-expanded", String(open));
  if (open) $("query").focus();
  else {
    $("query").value = "";
    $("search").focus();
    historyList();
  }
}
$("search").onclick = () => search($("query").hidden);
$("query").oninput = () => historyList();
$("shortcuts").onclick = () => $("help").showModal();

function providerList() {
  window.showAccounts?.();
  $("catalog").replaceChildren(...snapshot.providers.filter(p => p.id !== "openrouter" && !window.accountIds?.includes(p.id)).map(p => {
    const card = node("article", null, "surface");
    const row = node("div", null, "between");
    const label = !p.available ? "Unavailable" : p.manual ? "Manual" : p.cloud ? "Subscription" : "Local";
    row.append(node("h2", p.name), badge(label, !p.available ? "blocked" : p.manual ? "" : "complete"));
    window.brandModel?.(row.querySelector("h2"), p.id);
    card.append(row, node("p", p.detail));
    return card;
  }));
}

function showRouter() {
  const status = snapshot.router;
  const connected = Boolean(status?.connected);
  $("router-card").hidden = !byId("openrouter");
  $("router-instructions").hidden = $("router-offline").hidden = connected;
  $("router-online").hidden = !connected;
  $("router-state").dataset.state = connected ? "complete" : "";
  $("router-state").textContent = connected ? "Connected for this session" : "Disconnected";
  $("allowance").textContent = connected
    ? amount(status.remaining) + " remaining of " + amount(status.limit) + " key limit" : "";
  $("back-to-composer").hidden = runOrigin===undefined || !prepaid();
  $("paid-status").textContent = connected
    ? "Prepaid · " + amount(status.remaining) + " last reported key allowance"
    : "Connect a capped OpenRouter key to use paid models.";
}
async function manageKey(command, args) {
  const button = $(command.replace("_", "-"));
  const label = button.lastChild.textContent;
  button.lastChild.textContent = command === "router_disconnect" ? "Disconnecting…" : "Checking…";
  try {
    const status = await invoke(command, args);
    snapshot.router = status ?? {connected: false};
    showRouter();
    await refresh();
  } catch {
    // Keep backend responses and possible credential echoes out of the renderer.
    throw new Error(command === "router_disconnect"
      ? "Disconnect failed. Close Stratacode to clear the session."
      : "Unable to verify the key. Check your connection and use a valid standard key with a positive limit and no reset schedule.");
  } finally { button.lastChild.textContent = label; }
}
$("router-form").onsubmit = event => {
  event.preventDefault();
  const field = $("router-key");
  const key = field.value.trim();
  field.value = "";
  if (!key) return error("Enter a capped OpenRouter API key.");
  action(() => manageKey("router_connect", {key}));
};
$("router-refresh").onclick = () => action(() => manageKey("router_refresh"));
$("router-disconnect").onclick = () => action(() => manageKey("router_disconnect"));
for (const page of ["credits", "keys"]) {
  $("router-" + page).onclick = () => action(() => invoke("open_router_page", {page}));
}
$("router-setup").onclick = () => {
  $("run-settings").close();
  navigate("providers");
};
$("back-to-composer").onclick = async () => {
  await navigate("chat",runOrigin);
  setCoding(true);
  openRunSettings();
  $("paid-fields").scrollIntoView({block: "center"});
  $("paid-limit").focus({preventScroll: true});
};

function usageTable() {
  $("no-usage").hidden = snapshot.usage.length > 0;
  $("totals").replaceChildren(...snapshot.usage.map(u => {
    const row = node("tr");
    row.append(node("td", u.provider==="acp"?"Linked CLI":byId(u.provider)?.name || u.provider), node("td", u.model));
    row.append(node("td",u.calls.toLocaleString()), node("td",u.provider==="acp"?"—":u.input.toLocaleString()));
    for (const n of [u.cached,u.fresh]) {
      const partial=u.measured>0 && u.measured<u.calls;
      const cell=node("td",n==null ? "—" : n.toLocaleString()+(partial?"*":""));
      cell.title=u.measured+" of "+u.calls+" calls reported cache usage.";
      row.append(cell);
    }
    row.append(node("td",u.provider==="acp"?"—":u.output.toLocaleString()));
    row.append(node("td", u.provider === "openrouter" ? reportedCost(u) : "—"));
    return row;
  }));
}
function navigate(next, id = null) {
  if (view === "chat" && (next !== "chat" || id !== selected)) rememberRun();
  $("router-key").value = "";
  if (small.matches) sidebar(false);
  if (selected !== id || view !== next) {
    current = null;
    $("plan").replaceChildren();
    $("instruction").value = drafts.get("steer-" + id) || "";
    $("handoff").hidden = true;
    $("handoff").removeAttribute("data-call");
    $("retry").hidden = true;
    $("events").parentElement.open = false;
  }
  error("");
  view = next;
  selected = id;
  for (const el of all("main section")) el.hidden = el.id !== next;
  for (const btn of all("[data-view]")) {
    if (btn.dataset.view === next && !(next === "chat" && id !== null)) {
      btn.setAttribute("aria-current", "page");
      $("location").textContent = next === "usage" ? "Usage" : btn.firstElementChild.nextSibling.textContent;
    } else btn.removeAttribute("aria-current");
  }
  titleBar();
  if (next === "detail") {
    $("location").textContent = "Run #" + id;
    $("detail").hidden = !current;
    if (!current) $("location").textContent += " · Loading…";
  }
  if (next === "notes") $("location").textContent = "Project instructions";
  $("scroll").scrollTop = 0;
  historyList();
  return refresh();
}
all("[data-view]").forEach(btn => btn.onclick = () =>
  btn.id === "new-chat" ? openNewChat() : navigate(btn.dataset.view));
$("refresh").onclick = () => action(refresh);

async function refresh() {
  clearTimeout(timer);
  const ticket = ++version;
  try {
    const data = await invoke("snapshot");
    if (ticket !== version) return;
    online = true;
    if ($("alerts").dataset.refresh) error("");
    const providersChanged = JSON.stringify(data.providers) !== JSON.stringify(snapshot.providers);
    const historyChanged = ["runs", "spaces", "chats"].some(key => JSON.stringify(data[key]) !== JSON.stringify(snapshot[key]));
    snapshot = data;
    if (providersChanged) {
      const options = data.providers.map(p => new Option(p.name + (p.manual ? " · Manual" : p.paid ? " · Prepaid" : ""), p.id));
      $("provider").replaceChildren(...options);
      if (byId(profile)) $("provider").value = profile;
      chooseProfile();
    }
    showRouter();
    if (historyChanged || $("history").childElementCount === 0) historyList();
    if (view === "providers") providerList();
    if (view === "usage") usageTable();
    if (view === "chat") {
      const prior = chatPage?.id === selected ? chatPage : null;
      const detail = selected === null ? {status: "idle", messages: []} :
        await invoke("chat_detail", {id: selected, known: prior?.cursor ?? null});
      if (ticket !== version) return;
      if (detail.messages === null && prior?.cursor === detail.cursor) detail.messages = prior.messages;
      if (!Array.isArray(detail.messages)) throw new Error("Conversation changed. Refresh to reload it.");
      chatPage = selected === null ? null : {id: selected, cursor: detail.cursor, messages: detail.messages};
      showChat(detail);
    }
    if (view === "detail" && selected !== null) {
      const detail = await invoke("detail", {id: selected});
      if (ticket !== version) return;
      showRun(detail);
    }
    window.teamRefresh?.();
  } catch (e) {
    if (ticket !== version) return;
    online = false;
    if (!current && view === "detail") $("location").textContent = "Run unavailable";
    if (!$("history").childElementCount) $("history").textContent = "Projects unavailable";
    error(e);
    $("alerts").dataset.refresh = "true";
  } finally {
    if (ticket === version) {
      enable();
      if ((!document.hidden || window.promptQueue?.pending) && (!online || snapshot.chats.some(c => c.status === "working") || snapshot.runs.some(r => active(r.status)) || active(current?.status))) {
        timer = setTimeout(refresh, online ? 1600 : 6500);
      }
    }
  }
}
document.onvisibilitychange = () => document.hidden && !window.promptQueue?.pending ? clearTimeout(timer) : refresh();

for (let count = 1; count <= 12; count++) {
  $("limit").add(new Option(count === 1 ? "1 agent" : "Up to " + count, count));
}
function configure(expand) {
  $("routing").hidden = !expand;
  $("advanced").setAttribute("aria-expanded", String(expand));
  $("advanced").querySelector("span").textContent = expand ? "Collapse" : "Configure";
  $("summary").hidden = expand;
}
$("advanced").onclick = () => configure($("routing").hidden);
$("summary").onclick = () => configure(true);
function summary() {
  const model = $("model").value.trim(), advisor = paidAdvisor() ? $("advisor-model").value.trim() || "Choose model" : $("advisor").value.trim() || model;
  const names = {"gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.3-astra": "GPT-6.3 Astra"};
  $("models").textContent = byId(profile)?.manual ? "Manual exchange"
    : !model ? "Set a model ID" : "Orchestrator " + (names[model] ?? model) + (paidAdvisor() ? " · Paid senior advisor " : " · Senior advisor ") + (names[advisor] ?? advisor);
  if (paidWorkers()) $("models").textContent += " · Paid worker " + ($("worker-model").value.trim() || "Choose model");
  else if ($("agent").value.trim() && $("agent").value.trim() !== model && !byId(profile)?.manual) {
    $("models").textContent += " · Sub-agents " + $("agent").value.trim();
  }
  $("calls").textContent = ($("budget").value || "—") + " call limit";
  const provider = byId(profile);
  const route = provider?.manual ? provider.name+" · Manual" : (model ? pretty(model) : "Choose model");
  const billing = prepaid() ? "Paid · " : "";
  $("run-route").textContent = billing + route + " · " + (provider?.available ? $("calls").textContent : "Unavailable");
  $("run-route").dataset.paid = String(prepaid());
  window.brandModel?.($("run-route"), model);
  $("run-route").title = $("models").textContent;
}
function updateRoute() {
  const paid = prepaid();
  const worker = paidWorkers(), senior = paidAdvisor();
  const linked = profile==="codex" && linkedFields("");
  const single = linked || paid || byId(profile)?.manual;
  $("limit").value = single ? 1 : agentLimit;
  $("limit").disabled = Boolean(single);
  $("role-hint").hidden = Boolean(single && !linked);
  $("role-hint").textContent=linked ? "Linked CLI · One worker at a time. Check for extra charges in the CLI before starting. No OpenRouter or schedules." : "Choose auto for subscription routing or enter a model ID. Say “use 3 agents” to request an exact team. The budget includes reviews and retries.";
  $("mixed-option").hidden = profile !== "codex" || (!byId("openrouter") && !mixed());
  $("paid-fields").hidden = $("paid-banner").hidden = !paid;
  $("worker-field").hidden = $("worker-model").disabled = !worker;
  $("worker-model").required = worker;
  $("agent-field").hidden = $("agent").disabled = Boolean(worker || byId(profile)?.manual);
  $("advisor-field").hidden = senior;
  $("advisor").disabled = Boolean(senior || byId(profile)?.manual);
  $("paid-advisor-field").hidden = $("advisor-model").disabled = !senior;
  $("advisor-model").required = senior;
  $("paid-limit").disabled = !paid;
  $("paid-limit").required = paid;
  paidCatalog.syncLimit();
  if (paid) paidCatalog.load();
  $("paid-route").textContent = profile === "openrouter"
    ? "All model calls use OpenRouter credits, one at a time. Enter vendor/model IDs above."
    : "Codex plans the work. " + (worker ? "The paid worker handles first attempts. " : "Workers use ChatGPT. ") +
      (senior ? "The paid senior advisor handles escalations, repairs and every independent review." : "Codex handles escalations, repairs and reviews.") +
      " One worker at a time.";
  for (const id of ["model", "advisor", "agent"]) {
    if (profile === "codex") modelChoices($(id),"codex-models");
    else if (profile === "openrouter") modelChoices($(id),"model-list");
    else modelChoices($(id),null);
  }
  if (paid) configure(true);
  showRouter();
  summary();
}
function chooseProfile() {
  const p = byId($("provider").value);
  if (!p) return;
  if (profile && !byId(profile)?.manual) {
    routes.set(profile, [$("model").value, $("advisor").value, $("agent").value]);
  }
  if (profile !== p.id) {
    $("paid-workers").checked = false;
    $("paid-advisor").checked = false;
    $("paid-limit").value = "";
  }
  profile = p.id;
  const [model, advisor, agent] = p.manual ? ["manual", "manual", "manual"] : routes.get(p.id) || ["", "", ""];
  $("model").value = model;
  $("advisor").value = advisor;
  $("agent").value = agent;
  $("model").disabled = $("advisor").disabled = Boolean(p.manual);
  $("model").placeholder = p.paid ? "vendor/model" : p.id === "ollama" ? "Installed model tag" : "Model ID";
  $("advisor").placeholder = "Same as orchestrator";
  $("provider-info").textContent = p.detail;
  if (!model) configure(true);
  updateRoute();
  enable();
}
$("provider").onchange = chooseProfile;
for (const id of ["model","advisor","agent"]) for (const prefix of ["","space-"]) {
  $(prefix+id).addEventListener("change",()=>{
    if ($(prefix+"provider").value!=="codex") return;
    if ($(prefix+"model").value.startsWith("acp:") && $(prefix+"agent").value==="auto") $(prefix+"agent").value=$(prefix+"model").value;
    if(prefix)spaceRoute();else updateRoute();
  });
}
$("limit").onchange = () => { agentLimit = $("limit").value; };
for (const id of ["paid-workers","paid-advisor"]) $(id).onchange = () => {
  $("paid-limit").value = "";
  updateRoute();
  if ($(id).checked) $(id === "paid-workers" ? "worker-model" : "advisor-model").focus();
};
for (const id of ["model", "advisor", "agent", "budget", "worker-model", "advisor-model", "paid-limit"]) {
  $(id).oninput = summary;
  $(id).oninvalid = () => configure(true);
}

function validatePaid(c, previous) {
  if (!Number.isInteger(c.paid_limit_cents) || c.paid_limit_cents < 1 || c.paid_limit_cents > 100000) {
    throw new Error("Enter an authorized USD limit between $0.01 and $1,000.00.");
  }
  const models = c.provider === "openrouter" ? [c.model,c.advisor,c.agent || c.model] : [c.worker_model,c.paid_advisor].filter(Boolean);
  if (models.some(id => !/^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/i.test(id) ||
      id.includes("..") || /^(openrouter|preset)\//i.test(id))) {
    throw new Error("Use a direct vendor/model ID from OpenRouter. Presets and routing suffixes are unsupported.");
  }
  const status = snapshot.router;
  if (!status?.connected) throw new Error("Connect a capped OpenRouter key in Providers first.");
  if (!Number.isFinite(status.remaining) || status.remaining <= 0) {
    throw new Error("Check the key allowance in Providers. A positive balance is required.");
  }
  if (previous?.unknown_costs && !active(previous.status)) {
    throw new Error("A charge is still unconfirmed. Check OpenRouter activity before proceeding.");
  }
  const spent = previous?.cost_usd ?? 0;
  if (status.remaining + spent > c.paid_limit_cents / 100 + 1e-10) {
    throw new Error("The key allowance exceeds your remaining authorization. Lower the key limit on OpenRouter, then check the allowance in Providers.");
  }
}
async function confirmRun(c, label, previous) {
  const provider = byId(c.provider);
  if (!provider?.available) throw new Error("This provider is unavailable. Check Providers for setup details.");
  const paid = usesCredits(c), linked = linkedTeam(c);
  if (paid && linked) throw new Error("Use linked CLI roles separately from OpenRouter credits.");
  if(linked){
    const tools = await invoke("account_tools");
    for (const model of [c.model,c.agent,c.advisor]) {
      if (!model?.startsWith("acp:")) continue;
      const [,id]=model.split(":");
      if (!tools[id]?.acp || !tools[id].installed) throw new Error("Linked CLI unavailable. Check installed tools in Providers.");
    }
  }
  const regular = c.provider !== "openrouter";
  if (paid) validatePaid(c, previous);
  const {minimum,workers} = previous ? {} : await invoke("quality_budget",{config:{...c,confirmed:false}});
  if (minimum && c.budget<minimum) {
    openRunSettings();
    $("run-error").textContent = "Set the call budget to at least "+minimum+" for planning, retries and review. Unused calls aren’t sent.";
    $("budget").focus();
    return false;
  }
  const cloud = provider.cloud;
  $("confirm-title").textContent = label + " with " + (linked ? "linked accounts" : paid && regular ? "Codex and OpenRouter" : provider.name) + "?";
  $("billing").textContent = basename(c.project) + " · " + c.budget + " calls total · Git projects use the latest commit. Folders with no commit use a local snapshot of eligible files. Automated tests are optional. Use a trusted project. Git hooks and filters can run. " +
    (paid ? "Project excerpts, instructions, notes and changes may be shared with " + (regular ? "Codex, " : "") + "OpenRouter and its model providers."
    : cloud ? "Project excerpts, instructions, notes and changes are sent to the provider. Check model access and remaining usage before continuing."
    : provider.manual ? "Stratacode prepares prompts locally. You decide whether to share each one. " + provider.detail
    : "Project context is sent to your local server. " + provider.detail);
  if (c.tools) $("billing").textContent += " Codex skills and MCP tools are available unless disabled in Settings. Skill instructions and read-only MCP results may go to the selected models. External services may charge separately.";
  if (workers) $("billing").textContent += " You requested "+workers+" worker"+(workers===1?"":"s")+". Extra workers check separate aspects of the task. Coordination and independent review are separate.";
  if (linked) $("billing").textContent += " Orchestrator · "+c.model+" / Senior advisor · "+c.advisor+" / Worker · "+c.agent+". Linked CLIs use their own permissions, model defaults and billing. Account charges and internal tool calls cannot be capped here. Token usage may be unavailable.";
  if (!paid && c.provider==="codex" && c.agent==="auto") $("billing").textContent += " Automatic routing uses eligible ChatGPT models. The senior advisor handles difficult or uncertain decisions.";
  if (minimum) $("billing").textContent += " Quality checks require room for "+minimum+" calls including recovery. Unused calls aren’t sent.";
  $("paid-review").hidden = $("paid-check").hidden = !paid;
  $("paid-consent").required = paid;
  $("regular-consent").hidden = !regular;
  $("consent").required = regular;
  $("paid-consent").checked = $("consent").checked = $("trusted").checked = false;
  if (paid) {
    const routes = [
      (regular ? "Codex orchestrator · " : "Paid orchestrator · ") + c.model,
      (regular && !c.paid_advisor ? "Codex senior advisor · " : "Paid senior advisor · ") + (c.paid_advisor || c.advisor),
      (regular && !c.worker_model ? "Codex worker · " : "Paid worker · ") + (c.worker_model || c.agent || c.model)
    ];
    if (c.paid_advisor) routes.push("Escalations, repairs and every independent review use OpenRouter credits.");
    $("paid-review").textContent = routes.join("\n") + "\nShared key allowance · " + amount(snapshot.router.remaining) +
      " last reported across all runs." + (previous ? "\nReported on this run · " + amount(previous.cost_usd) : "") +
      (previous?.unknown_costs ? "\nThe current call can still be billed. Further calls wait for its cost." : "");
    $("paid-label").textContent = "I authorize paid OpenRouter requests up to " + amount(c.paid_limit_cents / 100) +
      " USD total for this run and the sharing above. My dedicated key has a non-resetting limit. Auto top-up and external provider keys (BYOK) are off.";
  }
  $("consent-label").textContent = linked
    ? "I authorize sending project context to these accounts. I checked their plans and disabled paid overages, API billing and auto-recharge."
    : paid && regular
    ? "I authorize the Codex roles above on my personal ChatGPT subscription with paid ChatGPT credits, overages and automatic recharge off."
    : cloud
    ? "I consent to sharing this context and use a personal subscription with no paid credits, overages or automatic recharge enabled."
    : provider.manual ? "I’ll review each prompt and check included usage before sharing."
    : "My server uses only local models and does not relay requests to cloud services.";
  $("trust").hidden = c.test === "git";
  $("trusted").required = !$("trust").hidden;
  $("trust").querySelector("span").textContent = "I trust this project and allow " + tests[c.test] +
    " to execute generated code outside a sandbox with my account permissions.";
  $("accept").textContent = paid ? label + " with credits" : label;
  const accepted = await openDialog($("confirm"));
  const confirmed = accepted && (!regular || $("consent").checked) &&
    (!paid || $("paid-consent").checked) && (c.test === "git" || $("trusted").checked);
  $("paid-consent").checked = $("consent").checked = $("trusted").checked = false;
  return confirmed;
}
function openDialog(dialog) {
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), {once: true}));
}
$("reuse").onclick = () => action(async () => {
  const {config} = current;
  if (!byId(config.provider)) throw new Error("This provider is no longer listed.");
  if (!(await openDialog($("reuse-setup")))) return;
  const chat = config.chat ?? null;
  runOrigin = undefined;
  drafts.set("chat-"+chat,config.task);
  runDrafts.set(chat,{settings:config,source:chat,active:true});
  await navigate("chat",chat);
  if (view==="chat" && selected===chat) openRunSettings();
});
function runConfig() {
  const model = $("model").value.trim();
  const config = {
    project: $("project").value.trim(), task: $("chat-input").value.trim(), provider: profile,
    model, advisor: $("advisor").value.trim() || model,
    agent: paidWorkers() ? model : $("agent").value.trim() || model,
    paid_advisor: paidAdvisor() ? $("advisor-model").value.trim() : null,
    worker_model: paidWorkers() ? $("worker-model").value.trim() : null,
    chat: codingChat(), tools: true,
    limit: Number($("limit").value), budget: Number($("budget").value), test: $("test").value
  };
  if (paidAdvisor() && !config.paid_advisor) throw new Error("Enter the paid senior advisor model ID.");
  if (paidWorkers() && !config.worker_model) throw new Error("Enter the paid worker model ID.");
  if (prepaid()) config.paid_limit_cents = Math.round($("paid-limit").valueAsNumber * 100);
  if (!config.project || !config.task) throw new Error("Choose a project folder and describe at least one requirement.");
  return config;
}
function submitRun() {
  if (photoDrafts.get(selected)?.length) return error("Coding requests use text. Remove the photos or switch to chat to send them.");
  if (!$("project").reportValidity() || !$("composer").reportValidity()) return;
  const origin = selected;
  action(async () => {
    const config = runConfig();
    if (await window.promptQueue?.sendCodeNow(config,origin)) return;
    if (!(await confirmRun(config, "Start run"))) return;
    config.confirmed = true;
    const id = await invoke("start", {config, paidConfirmed: reviewAccount(config)});
    if (drafts.get("chat-"+origin)?.trim() === config.task) {
      drafts.delete("chat-"+origin);
      runDrafts.delete(origin);
    }
    if (view!=="chat" || selected!==origin) return refresh();
    $("paid-limit").value = "";
    paidCatalog.syncLimit();
    if ($("chat-input").value.trim() === config.task) {
      $("chat-input").value = "";
      runOrigin = undefined;
    }
    navigate("detail", id);
  });
}
for (const btn of all("[data-browse]")) btn.onclick = () => action(async () => {
  const field = $(btn.dataset.browse);
  const path = await invoke("browse");
  if (!path) return;
  field.value = path;
  if (field.id === "project") projectChanged();
});

function noteFields() {
  const same = loadedProject && loadedProject === $("notes-project").value.trim();
  $("note").disabled = !same;
  $("note-status").textContent = same ? $("note").value.length + " / 4,000" :
    loadedProject ? "Showing notes for " + loadedProject + ". Load the new folder to switch." : "";
  enable();
}
$("notes-project").oninput = noteFields;
$("note").oninput = noteFields;
async function loadNotes() {
  const project = $("notes-project").value.trim();
  if (!project) throw new Error("Choose a project folder first.");
  if ($("note").value !== originalNote) {
    $("notes-project").value = loadedProject;
    noteFields();
    throw new Error("Save your edits before loading another project.");
  }
  $("note-status").textContent = "Loading…";
  $("note").disabled = true;
  try {
    originalNote = await invoke("notes", {project});
    loadedProject = project;
    $("note").value = originalNote;
    $("note").placeholder = "Add project conventions…";
  } finally { noteFields(); }
}
$("load-notes").onclick = () => action(loadNotes);
$("notebook").onsubmit = event => {
  event.preventDefault();
  action(async () => {
    if (!loadedProject || loadedProject !== $("notes-project").value.trim()) return loadNotes();
    const text = $("note").value;
    await invoke("save_notes", {project: loadedProject, text});
    originalNote = text;
    noteFields();
    if ($("note").value === text) $("note-status").textContent = "Instructions saved locally";
  });
};

// Render repository and model content as text, including diffs. Defer the line
// markup until a patch is actually opened and keep large diffs as one text node.
function patch(diff, title) {
  const panel = node("details");
  panel.append(node("summary", title));
  panel.ontoggle = () => {
    if (!panel.open || panel.childElementCount > 1) return;
    const pre = node("pre");
    pre.tabIndex = 0;
    const lines = diff.split("\n");
    if (lines.length > 1400) pre.textContent = diff;
    else for (const line of lines) {
      const tone = line.startsWith("@@") ? "chunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
      pre.append(node("span", line, tone));
    }
    panel.append(pre);
  };
  return panel;
}
function badge(label, state) {
  const el = node("span", label, "badge");
  el.dataset.state = state;
  return el;
}
function pathField(path) {
  const el = node("input", null, "path");
  el.value = path;
  el.readOnly = true;
  el.setAttribute("aria-label", "Isolated folder path");
  el.onclick = () => el.select();
  return el;
}
function requirements(items, previous) {
  const container = $("plan");
  for (const [index, item] of items.entries()) {
    const old = container.children[index];
    if (old && JSON.stringify(previous?.items[index]) === JSON.stringify(item)) continue;
    const panel = node("details", null, "surface");
    const head = node("summary");
    head.append(node("strong", item.id + ". " + item.text), badge(titleCase(item.status), item.status));
    panel.append(head);
    const tags = [
      item.model, item.effort && item.effort + " effort", item.attempts + " attempt" + (item.attempts === 1 ? "" : "s")
    ];
    panel.append(node("div", tags.filter(Boolean).join(" · "), "caption"));
    if (item.focus) panel.append(node("p", item.focus, "evidence"));
    if (item.evidence) panel.append(node("p", item.evidence, "evidence"));
    if (item.tree) panel.append(pathField(item.tree));
    if (item.diff) {
      const changes = patch(item.diff, "Requirement diff");
      changes.open = Boolean(old?.querySelector("details[open]"));
      panel.append(changes);
    }
    panel.open = old?.open ?? (item.status === "blocked" && !!item.evidence);
    if (old) old.replaceWith(panel);
    else container.append(panel);
  }
}
function showHandoff(r) {
  $("handoff").hidden = !r.pending || !active(r.status);
  if ($("handoff").hidden || $("handoff").dataset.call === String(r.pending.call)) return;
  $("handoff").dataset.call = String(r.pending.call);
  window.handoffAccount?.(r.config.provider);
  $("handoff-info").textContent = "Review the prompt before sharing with " + (byId(r.config.provider)?.name || r.config.provider) +
    ". Check included usage and disable extra charges. Select the prompt, press Ctrl+C and paste the provider’s answer below.";
  $("prompt").value = r.pending.prompt;
  $("response").value = drafts.get("reply-" + r.pending.call) || "";
}
function showRunUsage(rows) {
  $("run-usage").hidden = !rows.length;
  const sum = key => rows.reduce((total, row) => total + row[key], 0);
  const reported = sum("reported");
  const total = sum("input") + sum("output");
  $("run-usage-summary").textContent = reported
    ? total.toLocaleString() + " tokens" + (reported < sum("calls") ? "*" : "")
    : "No token counts yet";
  $("run-usage-rows").replaceChildren(...rows.map(u => {
    const row = node("tr");
    const model = node("td", u.model);
    model.append(node("small", u.provider==="acp"?"Linked CLI":byId(u.provider)?.name || u.provider));
    row.append(node("td", u.role), model, node("td", u.calls.toLocaleString()));
    for (const key of ["input", "cached", "fresh", "output"]) {
      const count = key === "cached" || key === "fresh" ? u.measured : u.reported;
      const cell = node("td", count ? u[key].toLocaleString() + (count < u.calls ? "*" : "") : "—");
      cell.title = count + " of " + u.calls + " calls reported this count.";
      row.append(cell);
    }
    return row;
  }));
}
function showRun(r) {
  const previous = current;
  current = r;
  $("detail").hidden = false;
  $("location").textContent = "Run #" + r.id;
  $("phase").dataset.state = r.status;
  $("phase").textContent = r.pending ? "Awaiting response" : titleCase(r.status);
  $("title").textContent = r.title;
  $("source").textContent = [r.project, r.base.slice(0, 9), "Revision " + r.revision,
    linkedTeam(r.config)?"Linked accounts":byId(r.config.provider)?.name || r.config.provider, "Orchestrator " + r.config.model,
    (r.config.paid_advisor ? "Paid senior advisor " : "Senior advisor ") + (r.config.paid_advisor || r.config.advisor),
    (r.config.worker_model ? "Paid worker " : "Sub-agent ") + (r.config.worker_model || r.config.agent || r.config.model), tests[r.config.test]].filter(Boolean).join(" · ");
  $("cancel").hidden = !active(r.status);
  $("failure").hidden = !r.error;
  $("failure").textContent = r.error;
  $("cost").textContent = r.used + " / " + r.budget + " calls";
  if (usesCredits(r.config)) $("cost").textContent += " · API " + reportedCost(r);
  $("progress-text").textContent = r.done + " of " + r.total + " requirements verified";
  $("progress").max = r.total;
  $("progress").value = r.done;
  if (previous?.id !== r.id) $("run-usage").open = false;
  if (JSON.stringify(previous?.usage) !== JSON.stringify(r.usage)) showRunUsage(r.usage);
  showHandoff(r);
  requirements(r.items, previous);
  if (r.tree !== previous?.tree || r.diff !== previous?.diff || r.status !== previous?.status) {
    const result = $("result");
    result.hidden = !(r.tree || r.diff);
    result.replaceChildren(node("h2", r.status === "complete" ? "Verified changes" : "Working copy"),
      node("p", "Changes remain separate from your original folder.", "hint"));
    if (r.tree) result.append(pathField(r.tree));
    if (r.diff) result.append(patch(r.diff, "Combined diff"));
  }
  if (previous?.instructions.length !== r.instructions.length) {
    $("steering").replaceChildren(...r.instructions.map((s, i) => node("p", "Instruction " + (i + 1) + " · " + s)));
  }
  $("follow").hidden = r.instructions.length >= 20 || r.used >= 200;
  const retry = ["blocked", "cancelled"].includes(r.status) && r.used < 200;
  if (retry && ($("retry").hidden || r.revision !== previous?.revision)) {
    $("new-budget").min = r.minimum_total;
    $("new-budget").value = Math.max(r.minimum_total, r.budget);
  }
  $("retry").hidden = !retry;
  if (JSON.stringify(previous?.events) !== JSON.stringify(r.events)) {
    $("events").replaceChildren(...[...r.events].reverse().map(event => {
      const entry = node("li");
      const date = new Date(event.at * 1000);
      const time = node("time", date.toLocaleTimeString([], {hour12: false}));
      time.title = date.toLocaleString();
      entry.append(time, node("span", event.message));
      return entry;
    }));
  }
}

$("select-prompt").onclick = () => $("prompt").select();
$("response").oninput = () => drafts.set("reply-" + current.pending.call, $("response").value);
$("instruction").oninput = () => drafts.set("steer-" + selected, $("instruction").value);
$("handoff").onsubmit = event => {
  event.preventDefault();
  action(async () => {
    const {id, pending} = current;
    if (!pending) return;
    const text = $("response").value;
    await invoke("respond", {id, call: pending.call, text});
    drafts.delete("reply-" + pending.call);
    if (current?.pending?.call === pending.call) $("handoff").hidden = true;
    await refresh();
  });
};
$("follow").onsubmit = event => {
  event.preventDefault();
  action(async () => {
    const {id, config} = current;
    const text = $("instruction").value;
    if (!text.trim()) throw new Error("Enter an instruction before updating this run.");
    if (!(await confirmRun(config, "Update run", current))) return;
    await invoke("steer", {id, text, paidConfirmed: reviewAccount(config)});
    if (drafts.get("steer-" + id) === text) drafts.delete("steer-" + id);
    if (selected === id && $("instruction").value === text) $("instruction").value = "";
    await refresh();
  });
};
$("retry").onsubmit = event => {
  event.preventDefault();
  action(async () => {
    const {id, config} = current;
    const budget = Number($("new-budget").value);
    if (!(await confirmRun({...config, budget}, "Resume run", current))) return;
    await invoke("resume", {id, budget, paidConfirmed: reviewAccount(config)});
    await refresh();
  });
};
$("cancel").onclick = () => action(async () => {
  await invoke("cancel", {id: selected});
  await refresh();
});

// Keep keyboard navigation inside the visible workspace. Remember only
// connected controls so a refreshed sidebar cannot capture focus offscreen.
const panelFocus = new Map();
const regions = ["rail", "scroll", "work-side"];
document.addEventListener("focusin", event => {
  for (const id of regions) {
    if ($(id).contains(event.target)) panelFocus.set(id, event.target);
  }
});
document.addEventListener("keydown", event => {
  if (event.defaultPrevented || document.querySelector("dialog[open]") || event.isComposing || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "f6" && !event.ctrlKey && !event.metaKey) {
    const visible = el => el && !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    const panels = regions.map(id => $(id)).filter(visible);
    if (!panels.length) return;
    const index = panels.findIndex(el => el.contains(document.activeElement));
    const next = index < 0 ? (event.shiftKey ? panels.length - 1 : 0) :
      (index + panels.length + (event.shiftKey ? -1 : 1)) % panels.length;
    const panel = panels[next], last = panelFocus.get(panel.id);
    const target = visible(last) && panel.contains(last) ? last :
      [...panel.querySelectorAll('textarea, [aria-current="page"], button, input, select, summary')].find(visible);
    if (!target) return;
    event.preventDefault();
    target.focus();
    return;
  }
  if (event.ctrlKey && event.shiftKey && key === "c" && view === "chat") {
    event.preventDefault();
    if (!event.repeat) $("start-code").click();
  } else if (event.ctrlKey && !event.shiftKey) {
    if (key === "n") openNewChat();
    else if (key === "b") sidebar($("rail").hidden);
    else if (key === "enter" && !busy) {
      const form = event.target.form;
      if (form===$("chat-form") || form===$("composer") || form===$("follow")) {
        if (!event.repeat) window.promptQueue.enqueue();
      } else if (form && !form.hidden && form.querySelector('button[type="submit"]:enabled')) form.requestSubmit();
    } else return;
    event.preventDefault();
  } else if (key === "escape" && !$("query").hidden) search(false);
  else if (key === "?" && !event.target.matches("input, textarea, select")) $("help").showModal();
});
