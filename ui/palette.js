"use strict";
(() => {
  const palette = node("dialog");
  palette.id = "palette";
  palette.setAttribute("aria-label", "Command palette");
  const top = node("div", null, "palette-top");
  const input = node("input");
  input.id = "palette-query";
  input.placeholder = "Find a command, project, chat or run…";
  input.autocomplete = "off";
  input.autofocus = true;
  input.maxLength = 160;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "Search commands and workspace");
  input.setAttribute("aria-controls", "palette-options");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  const close = node("button");
  close.setAttribute("aria-label", "Close command palette");
  close.append(node("kbd", "Esc"));
  close.onclick = () => palette.close();
  top.append(icon("search"), input, close);
  const list = node("div");
  list.id = "palette-options";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Matches");
  const empty = node("p", "No matches. Try a shorter name or a chat number.", "palette-empty");
  const bottom = node("div", null, "palette-bottom");
  const count = node("span");
  count.setAttribute("role", "status");
  bottom.append(count, node("kbd", "↑"), node("kbd", "↓"), node("span", "Move"),
    node("kbd", "Enter"), node("span", "Open"));
  palette.append(top, list, empty, bottom);
  document.body.append(palette);

  const normalize = value => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  const click = id => () => $(id).click();
  function catalogue() {
    const rows = [];
    function add(symbol, label, info, open, aliases = "", shortcut = "") {
      rows.push({symbol, label, info, open, shortcut, title: normalize(label),
        keywords: normalize(info + " " + aliases)});
    }
    add("write", "New chat", "Start in Code", click("new-chat"), "conversation", "Ctrl N");
    add("bubble", "Just chat", "Switch to conversation", async () => {
      if (view !== "chat") await navigate("chat");
      if (view === "chat" && !$("start-code").disabled) setCoding(false);
    }, "standalone message chat without code");
    add("code", "Code in chat", "Use the chat composer", async () => {
      if (view !== "chat") await navigate("chat");
      if (view === "chat" && online && !busy) setCoding(true);
    }, "new coding run build");
    if (view==="chat" && coding()) add("sliders","Run settings","Team and checks",click("run-options"),"models budget");
    add("clock", "Scheduled tasks", "Automations", click("schedule-nav"), "timer");
    add("chart", "Usage", "Plan and models", () => navigate("usage"), "subscription quota tokens budget");
    add("plug", "Providers", "Connections", () => navigate("providers"), "API");
    add("gear", "Settings", "Preferences", click("settings"), "master instruction animations motion skills connections");
    add("notes", "Skills", "Insert reusable instructions", click("skills-open"), "library codex");
    add("plug", "MCP connections", "Codex configuration", click("mcp-open"), "servers tools");
    add("folder", "Add project", "Choose a folder", click("new-project"));
    add("group", "New chat group", "Organize chats", click("group-chat"));
    add("panel", "Computer control", "Choose a window", click("open-computer"), "screen");
    add("keyboard", "Keyboard shortcuts", "Help", click("shortcuts"), "keys", "?");
    add("panel", "Toggle sidebar", "Workspace", click("toggle"), "navigation", "Ctrl B");
    add("search", "Filter sidebar", "Projects and chats", () => search(true), "find workspace");
    if (view === "chat" && selected !== null) {
      add("bubble", "Chat connections", "Current chat", click("contacts"), "message send link");
      if (selectedSpace()) add("gear", selectedSpace().path ? "Project settings" : "Group settings",
        selectedSpace().name, click("project-settings"), "instructions advisor model");
      if (selectedSpace()?.path) add("users", "Team and branches", "Current chat", click("work-toggle"), "git worktrees agents senior advisor");
    }
    const spaces = new Map(snapshot.spaces.map(s => [s.id, s]));
    const entry = new Map();
    for (const chat of snapshot.chats) {
      if (chat.main || !entry.has(chat.space)) entry.set(chat.space, chat.id);
    }
    for (const s of snapshot.spaces) {
      const id = entry.get(s.id);
      add(s.path ? "folder" : "group", s.name, s.path ? "Project" : id ? "Group" : "Group settings",
        () => id ? navigate("chat", id) : openSpace(s), s.path);
    }
    for (const c of snapshot.chats) {
      const parent = spaces.get(c.space)?.name || "Chat";
      add(c.parent ? "route" : "bubble", c.title, parent + " · #" + c.id,
        () => navigate("chat", c.id), "chat " + c.status);
    }
    for (const run of snapshot.runs) {
      add("code", run.title, "Run #" + run.id + " · " + run.status,
        () => navigate("detail", run.id), basename(run.project));
    }
    return rows;
  }

  // Prefer contiguous title matches over abbreviations and secondary metadata.
  function score(row, words) {
    let total = 0;
    for (const word of words) {
      const at = row.title.indexOf(word);
      if (row.title === word || (word.startsWith("#") && row.keywords.split(" ").includes(word))) total += 120;
      else if (at === 0) total += 100;
      else if (at > 0) total += 80;
      else if (row.keywords.includes(word)) total += 60;
      else {
        let start = 0;
        for (const ch of word) {
          const next = row.title.indexOf(ch, start);
          if (next < 0) return -1;
          start = next + ch.length;
        }
        total += 30 - Math.min(29, start - word.length);
      }
    }
    return total;
  }

  const batch = 40;
  let rows = [], matches = [], selectedIndex = -1;
  function appendBatch() {
    const end = Math.min(matches.length, list.childElementCount + batch);
    const fragment = document.createDocumentFragment();
    for (let i = list.childElementCount; i < end; i++) {
      const {symbol, label, info, shortcut} = matches[i];
      const result = node("div", null, "palette-row");
      result.id = "palette-option-" + i;
      result.setAttribute("role", "option");
      result.setAttribute("aria-selected", "false");
      result.setAttribute("aria-posinset", i + 1);
      result.setAttribute("aria-setsize", matches.length);
      result.title = label + " · " + info;
      result.append(icon(symbol), node("span", label), node("small", info));
      if (shortcut) result.append(node("kbd", shortcut));
      result.onpointermove = e => { if (e.pointerType === "mouse") choose(i, false); };
      result.onmousedown = e => e.preventDefault();
      result.onclick = () => activate(i);
      fragment.append(result);
    }
    list.append(fragment);
  }
  list.onscroll = () => {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 90) appendBatch();
  };
  function choose(index, scroll) {
    if (index === selectedIndex || index < 0 || index >= matches.length) return;
    if (index >= list.childElementCount) appendBatch();
    list.children[selectedIndex]?.setAttribute("aria-selected", "false");
    selectedIndex = index;
    const row = list.children[index];
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({block:"nearest"});
  }
  function filter() {
    const words = normalize(input.value).trim().split(/\s+/).filter(Boolean);
    matches = words.length ? rows.map(row => ({row, rank:score(row, words)}))
      .filter(item => item.rank >= 0).sort((a,b) => b.rank - a.rank).map(item => item.row) : rows;
    selectedIndex = -1;
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren();
    list.scrollTop = 0;
    count.textContent = matches.length === 1 ? "1 result" : matches.length + " results";
    empty.hidden = matches.length > 0;
    appendBatch();
    choose(0, false);
  }
  function activate(index) {
    if (!palette.open || !matches[index]) return;
    const run = matches[index].open;
    palette.close();
    run();
  }
  function show() {
    if (document.querySelector("dialog[open]")) return;
    rows = catalogue();
    input.value = "";
    filter();
    palette.showModal();
    input.focus();
  }
  palette.onclose = () => {
    if (palette.open) return;
    input.value = "";
    rows = matches = [];
    list.replaceChildren();
  };
  input.oninput = filter;
  input.onkeydown = e => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowDown") choose(selectedIndex + 1, true);
    else if (e.key === "ArrowUp") choose(selectedIndex - 1, true);
    else if (e.key === "Enter") activate(selectedIndex);
    else return;
    e.preventDefault();
  };
  if (!document.querySelector("[data-palette]")) {
    const button = tool("keyboard", "Command palette (Ctrl K)", show);
    button.dataset.palette = "";
    $("search").before(button);
  }
  for (const button of all("[data-palette]")) {
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", "palette");
    button.setAttribute("aria-keyshortcuts", "Control+k");
    button.onclick = show;
  }
  document.addEventListener("keydown", e => {
    if (e.isComposing || e.altKey || e.shiftKey || e.metaKey || !e.ctrlKey || e.key.toLowerCase() !== "k") return;
    if (document.querySelector("dialog[open]") && !palette.open) return;
    e.preventDefault();
    if (!e.repeat) palette.open ? palette.close() : show();
  }, true);
})();
