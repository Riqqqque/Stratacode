"use strict";
const sidebarPins = (() => {
  const storage = "sidebar.pins.v1", keys = new Set();
  const list = $("pinned-list");
  paths.pin = "M15 3l6 6-2 1-4 4v4l-2 1-8-8 1-2h4l4-4zM9 15l-6 6";
  paths.unpin = "M3 3l18 18M9 15l-6 6m3-12-1 2 8 8 2-1m1-5 3-3 2-1-6-6-1 2-3 3";
  try {
    const saved = JSON.parse(localStorage.getItem(storage));
    if (Array.isArray(saved)) for (const key of saved) {
      if (typeof key === "string" && /^(chat|space):[1-9]\d*$/.test(key)) keys.add(key);
    }
  } catch { /* An unreadable list leaves the original sidebar intact. */ }
  function save() {
    try { localStorage.setItem(storage,JSON.stringify([...keys])); }
    catch { error("Pinned items will only be remembered for this session."); }
  }
  function toggle(key) {
    if (!keys.delete(key)) keys.add(key);
    save();
    historyList();
  }
  function reveal(id) {
    closed.delete(id);
    historyList();
    const original = $("history").querySelector('[data-space="'+id+'"]');
    original?.focus({preventScroll:true});
    original?.scrollIntoView({block:"nearest"});
  }
  // Keep IDs only. Titles, activity and permissions come from the current tree.
  function render(visible, chats) {
    const rows = document.createDocumentFragment();
    const focused = document.activeElement?.dataset.pin;
    let removed = false;
    for (const key of keys) {
      const chat = key.startsWith("chat:");
      const record = visible.get(key);
      if (!record) {
        // A filtered entry must survive. Prune only after a successful snapshot.
        const id = Number(key.split(":")[1]);
        if (online && !(chat ? chats.has(id) : projectFor(id))) {
          keys.delete(key);
          removed = true;
        }
        continue;
      }
      const {item,working,subchat} = record;
      const name = chat ? item.title : item.name;
      const row = node("div",null,"tree-row"), entry = node("button",null,"entry");
      entry.dataset.pin = key;
      entry.toggleAttribute("data-subchat",!!subchat);
      entry.setAttribute("aria-haspopup","menu");
      entry.title = name+" · Right-click for actions";
      entry.append(icon(chat ? "bubble" : item.path ? "folder" : "group"),node("span",name));
      if (working) entry.append(thinkingDots(chat ? "Working" : "A chat is working"));
      if (chat && view==="chat" && selected===item.id) entry.setAttribute("aria-current","page");
      entry.onclick = () => chat ? navigate("chat",item.id) : reveal(item.id);
      row.append(entry);
      rows.append(row);
    }
    if (removed) save();
    $("pinned").hidden = !rows.childElementCount;
    list.replaceChildren(rows);
    if (focused) list.querySelector('[data-pin="'+focused+'"]')?.focus({preventScroll:true});
  }
  return {has:key=>keys.has(key),toggle,render};
})();
