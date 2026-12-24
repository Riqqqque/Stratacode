"use strict";
(() => {
  const history = $("history"), pins = $("pinned-list"), menu = node("div");
  menu.id = "sidebar-menu";
  menu.popover = "manual";
  menu.setAttribute("role","menu");
  document.body.append(menu);
  paths.trash = "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7";

  // The list may be replaced by a snapshot while a menu or dialog is open.
  let selector;
  const origin = () => pins.querySelector(selector) || history.querySelector(selector);
  const focusOrigin = () => (origin() || $("new-chat")).focus({preventScroll:true});
  function close(restore = false) {
    if (!menu.matches(":popover-open")) return;
    menu.hidePopover();
    if (restore) focusOrigin();
  }
  async function afterDelete(chat) {
    const id = chat.id;
    if (runOrigin === id) runOrigin = undefined;
    if (codeSource === id) codeSource = null;
    if (chatPage?.id === id) chatPage = null;
    drafts.delete("chat-"+id);
    for (const map of [runDrafts,photoDrafts,chatModels,chatEfforts,authorizedChats]) map.delete(id);
    if (view === "chat" && selected === id) await navigate("chat",chat.parent ?? null);
    else await refresh();
  }

  function edit(item,kind,remove = false) {
    const dialog = node("dialog"), form = node("form"), chat = kind === "chat";
    const name = chat ? item.title : item.name, id = item.id;
    const heading = node("h2",remove ? "Delete chat?" : "Rename "+kind);
    const desc = node("p"), input = node("input"), message = node("p");
    const controls = node("div",null,"actions");
    const submit = node("button",remove ? "Delete chat" : "Save",remove ? "secondary destructive" : "primary");
    const cancel = node("button","Cancel","secondary");
    dialog.id = "sidebar-edit";
    heading.id = "sidebar-edit-title";
    desc.id = "sidebar-edit-description";
    dialog.setAttribute("aria-labelledby",heading.id);
    dialog.setAttribute("aria-describedby",desc.id);
    message.setAttribute("role","alert");
    cancel.type = "button";
    cancel.onclick = () => dialog.close();
    submit.type = "submit";
    controls.append(cancel,submit);
    form.append(heading,desc);
    if (remove) {
      desc.append(node("strong","“"+name+"”")," and its messages, photos and drafts will be permanently deleted. "+
        "This chat will be removed from other chats’ contacts. Coding runs remain read-only. Project files and messages sent elsewhere stay intact.");
      cancel.autofocus = true;
    } else {
      desc.textContent = kind === "project" ? "This changes the project name in Strata. The folder on disk stays the same." : "Use 1–100 characters.";
      input.value = name;
      input.setAttribute("aria-label",chat ? "Chat title" : titleCase(kind)+" name");
      input.required = true;
      input.autofocus = true;
      form.append(input);
    }
    form.append(message,controls);
    dialog.append(form);
    document.body.append(dialog);
    dialog.oncancel = e => { if (submit.disabled) e.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      const value = input.value.trim();
      if (!remove && (!value || [...value].length > 100)) {
        message.textContent = "Use a name of 1–100 characters.";
        input.focus();
        return;
      }
      if (busy || importingPhotos) {
        message.textContent = "Wait for the current action to finish, then try again.";
        return;
      }
      submit.disabled = cancel.disabled = input.disabled = true;
      try {
        if (remove) await invoke("delete_chat",{id});
        else if (chat) await invoke("rename_chat",{id,title:value});
        else await invoke("rename_space",{id,name:value});
      } catch (err) {
        message.textContent = String(err);
        submit.disabled = cancel.disabled = input.disabled = false;
        (remove ? cancel : input).focus();
        return;
      }
      dialog.close();
      if (remove) await afterDelete(item);
      else { await refresh(); focusOrigin(); }
    };
    dialog.showModal();
    if (!remove) input.select();
  }

  function add(symbol,label,run) {
    const button = node("button");
    button.setAttribute("role","menuitem");
    button.tabIndex = -1;
    button.append(icon(symbol),label);
    if (symbol === "trash") button.className = "destructive";
    button.onclick = () => { close(true); run(); };
    menu.append(button);
  }
  const copy = text => action(() => navigator.clipboard.writeText(text));
  function open(event,keyboard = false) {
    const row = event.target.closest(".tree-row"), entry = row?.querySelector(".entry");
    if (!entry || window.sidebarOrder.dragging) return;
    event.preventDefault();
    const pin = entry.dataset.pin;
    const [type,id] = pin ? pin.split(":") : [];
    const chat = threadFor(Number(type==="chat" ? id : entry.dataset.chat));
    const space = projectFor(chat ? chat.space : Number(type==="space" ? id : entry.dataset.space));
    if (!chat && !space) return;
    const original = chat ? '[data-chat="'+chat.id+'"]' : '[data-space="'+space.id+'"]';
    selector = pin ? '[data-pin="'+pin+'"]' : original;
    const kind = space?.path ? "project" : "group";
    const key = chat ? "chat:"+chat.id : "space:"+space.id;
    const pinned = sidebarPins.has(key);
    const pinAction = () => add(pinned ? "unpin" : "pin",(pinned ? "Unpin " : "Pin ")+(chat ? "chat" : kind),()=>{
      sidebarPins.toggle(key);
      selector = original;
      focusOrigin();
    });
    menu.replaceChildren();
    menu.setAttribute("aria-label",chat ? chat.title : space.name);
    if (chat) {
      add("bubble","Open chat",()=>navigate("chat",chat.id));
      pinAction();
      if (row.querySelector(".icon") || entry.hasAttribute("data-subchat")) add("route","New subchat",()=>newThread(chat.space,chat.id));
      add("write","Rename chat",()=>edit(chat,"chat"));
      add("copy","Copy chat ID",()=>copy("#"+chat.id));
      if (space) add("gear",titleCase(kind)+" settings",()=>openSpace(space));
      if (!chat.main) add("trash","Delete chat",()=>edit(chat,"chat",true));
    } else {
      const main = snapshot.chats.find(c=>c.space===space.id && c.main);
      add("plus","New chat",()=>newThread(space.id,main?.id ?? null));
      pinAction();
      if (main) add("bubble","Open main chat",()=>{
        closed.delete(space.id);
        navigate("chat",main.id);
      });
      add("gear",titleCase(kind)+" settings",()=>openSpace(space));
      add("write","Rename "+kind,()=>edit(space,kind));
      if (space.path) {
        add("external","Open in File Explorer",()=>action(()=>invoke("open_folder",{id:space.id})));
        add("copy","Copy folder path",()=>copy(space.path));
      }
      const expanded = history.querySelector(original)?.getAttribute("aria-expanded")==="true";
      add("chevron",expanded ? "Collapse" : "Expand",()=>history.querySelector(original)?.click());
    }
    menu.showPopover();
    const rect = entry.getBoundingClientRect();
    const x = keyboard ? rect.left + 16 : event.clientX;
    const y = keyboard ? rect.bottom : event.clientY;
    menu.style.left = Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+"px";
    menu.style.top = Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+"px";
    menu.firstElementChild.focus({preventScroll:true});
  }
  for (const list of [history,pins]) {
    list.addEventListener("contextmenu",e=>open(e));
    list.addEventListener("keydown",e=>{
      if (e.key==="ContextMenu" || (e.shiftKey && e.key==="F10")) open(e,true);
    });
    list.addEventListener("scroll",()=>close());
  }
  document.addEventListener("pointerdown",e=>{ if (!menu.contains(e.target)) close(); },true);
  document.addEventListener("focusin",e=>{ if (!menu.contains(e.target)) close(); });
  window.addEventListener("resize",()=>close());
  window.addEventListener("blur",()=>close());
  menu.onkeydown = e => {
    e.stopPropagation();
    if (e.key==="Tab") return close(true);
    if (e.key==="Escape") { e.preventDefault(); return close(true); }
    const items = [...menu.children], index = items.indexOf(document.activeElement);
    const target = {Home:0,End:items.length-1,ArrowDown:index+1,ArrowUp:index-1}[e.key];
    if (target == null) return;
    e.preventDefault();
    items[(target + items.length) % items.length].focus();
  };
})();
