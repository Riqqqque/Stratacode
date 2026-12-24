"use strict";
const projectFor = id => snapshot.spaces.find(p => p.id === id);
const threadFor = id => snapshot.chats.find(c => c.id === id);
const selectedSpace = () => projectFor(threadFor(selected)?.space);
const defaultModel = "gpt-6.2-sol";
const closed = new Set(), authorizedChats = new Map(), chatModels = new Map();
const pretty = id => id.replace(/^acp:([^:]+):(.+)$/,(_,name,model)=>(window.cliRoles?.[name]||name)+" · "+model).replace(/^gpt-([\d.]+)-([a-z]+)$/i,(_,v,n)=>"GPT-"+v+" "+titleCase(n));
let codeSource = null, chatKey, chatPage = null, shownChat = "", editing = null, checking = false;
const runDrafts = new Map();
let runOrigin;
const coding = () => !$("composer").hidden;
function tool(name, label, fn) {
  const btn = node("button", null, "icon");
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.append(icon(name));
  btn.onclick = fn;
  return btn;
}
function thinkingDots(title) {
  const dot = node("span", "", "status-dot working");
  dot.dataset.state = "working";
  dot.title = title;
  dot.setAttribute("role","img");
  dot.setAttribute("aria-label",dot.title);
  dot.append(node("i"),node("i"),node("i"));
  return dot;
}
function historyList() {
  if(window.sidebarOrder?.dragging) return;
  const pinned = new Map();
  const query = $("query").value.trim().toLowerCase();
  const match = (...terms) => terms.join(" ").toLowerCase().includes(query);
  const tree = document.createDocumentFragment();
  const order = window.sidebarOrder;
  const children = new Map(), jobs = new Map(), working = new Set();
  function add(map,key,value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  const ids = new Map(snapshot.chats.map(c => [c.id, c]));
  for (const c of snapshot.chats) {
    add(children,c.parent ? "c" + c.parent : "p" + c.space, c);
    if (c.status === "working") working.add(c.space);
  }
  for (const r of snapshot.runs) {
    const chat = ids.get(r.chat);
    add(jobs,chat?.id ?? null,r);
    if (chat && active(r.status)) working.add(chat.space);
  }
  function rows(parent, include, depth) {
    const out = document.createDocumentFragment();
    for (const c of order.sort(parent, children.get(parent) || [])) {
      const runs = jobs.get(c.id) || [];
      const state = runs.some(r => active(r.status)) ? "working" : c.status;
      const matches = include || match(c.title,state) || runs.some(r=>match(r.title,r.status));
      const visible = matches && order.match(c,state);
      const nested = depth < 8 ? rows("c"+c.id,matches,depth+1) : document.createDocumentFragment();
      if (!visible && !nested.childElementCount) continue;
      if (visible && sidebarPins.has("chat:"+c.id))
        pinned.set("chat:"+c.id,{item:c,working:state==="working",subchat:depth<8});
      const row = node("div",null,"tree-row");
      row.dataset.scope = parent;
      const b = node("button",null,"entry");
      b.title = c.title+" · #"+c.id;
      b.dataset.chat = c.id;
      b.setAttribute("aria-haspopup","menu");
      b.append(icon(c.main ? "bubble" : c.parent ? "route" : "bubble"),node("span",c.title));
      b.onclick = () => navigate("chat", c.id);
      if (view === "chat" && selected === c.id) b.setAttribute("aria-current","page");
      if (state === "working") b.append(thinkingDots("Working"));
      row.append(b);
      if (depth < 8) row.append(tool("plus","Start subchat under "+c.title,() => newThread(c.space,c.id)));
      out.append(row);
      if (nested.childElementCount) {
        const wrap = node("div", null, "nest");
        wrap.append(nested);
        out.append(wrap);
      }
    }
    return out;
  }
  function projectRow(p) {
    const visible = match(p.name,p.path);
    const nested = rows("p"+p.id,visible,0);
    if ((!visible || order.filtered) && !nested.childElementCount) return;
    const row = node("div",null,"tree-row folder-row");
    row.dataset.scope = p.path ? "projects" : "groups";
    const open = !!query || order.filtered || !closed.has(p.id);
    if (sidebarPins.has("space:"+p.id))
      pinned.set("space:"+p.id,{item:p,working:!open && working.has(p.id)});
    const b = node("button",null,"entry");
    b.dataset.space = p.id;
    b.title = p.path || p.name;
    b.setAttribute("aria-expanded",String(open));
    b.setAttribute("aria-haspopup","menu");
    b.append(icon("chevron"),icon(p.path ? "folder" : "group"),node("span",p.name));
    if (!open && working.has(p.id)) b.append(thinkingDots("A chat is working"));
    b.onclick = () => {
      if (query || order.filtered) { order.clearFilter(); search(false); }
      if (open) closed.add(p.id); else closed.delete(p.id);
      historyList();
      $("history").querySelector('[data-space="'+p.id+'"]')?.focus();
    };
    const main = snapshot.chats.find(c => c.space === p.id && c.main);
    row.append(b, tool("plus","New chat in "+p.name,()=>newThread(p.id,main?.id ?? null)),
      tool("gear","Settings for "+p.name,()=>openSpace(p)));
    tree.append(row);
    if (open) {
      const wrap = node("div",null,"nest");
      if (!nested.childElementCount) {
        const first = node("button","Start a chat","entry");
        first.onclick = () => newThread(p.id,null);
        nested.append(first);
      }
      wrap.append(nested);
      tree.append(wrap);
    }
  }
  for (const p of order.sort("projects",snapshot.spaces.filter(p => p.path))) projectRow(p);
  if (!tree.childElementCount && !query && !order.filtered) {
    const b = node("button",null,"entry add-project");
    b.append(icon("folder"),node("span","Add a project folder"));
    b.onclick = () => openSpace();
    tree.append(b);
  }
  const heading = node("div",null,"history-label");
  const addGroup = tool("group","New chat group",()=>openSpace(null,true));
  addGroup.id = "new-group";
  heading.append(node("h2","Chats","eyebrow"), addGroup);
  tree.append(heading);
  const before = tree.childElementCount;
  for (const p of order.sort("groups",snapshot.spaces.filter(p => !p.path))) projectRow(p);
  tree.append(rows("pnull",false,0));
  if (tree.childElementCount === before) tree.append(node("p",query || order.filtered ? "No matching chats." : "Personal chats and groups appear here."));
  $("history").replaceChildren(tree);
  sidebarPins.render(pinned,ids);
}

function newThread(space,parent) {
  action(async () => {
    const id = await invoke("create_chat",{space,parent,title:""});
    closed.delete(space);
    // A new idle chat may not match the current status or text filter.
    if (window.sidebarOrder.filtered) window.sidebarOrder.clearFilter();
    if (!$("query").hidden) search(false);
    await navigate("chat",id);
  });
}
// Keep at most the live page and one older page. A poll can update the live
// page while someone reads history, without replacing their current viewport.
const chatPager = node("div",null,"chat-pager");
chatPager.id = "chat-pager";
chatPager.hidden = true;
chatPager.setAttribute("role","navigation");
chatPager.setAttribute("aria-label","Conversation history");
const pageStatus = node("span",null,"page-status");
pageStatus.setAttribute("role","status");
function pageButton(id, label, hint, fn) {
  const b = node("button",label,"flat");
  b.type = "button";
  b.id = id;
  b.title = hint;
  b.setAttribute("aria-controls","messages");
  b.onclick = fn;
  return b;
}
let liveDetail = null, olderPage = null, paging = false, pageTicket = 0;
const showOlder = pageButton("chat-older","Older","Read up to 100 earlier messages",()=>browseChat(false));
const showNewer = pageButton("chat-newer","Newer","Read the next page of this conversation",()=>browseChat(true));
const showLatest = pageButton("chat-latest","Latest","Return to the newest messages and schedule drafts",()=>{
  leaveHistory();
  if (liveDetail) showChat(liveDetail);
  $("chat-input").focus({preventScroll:true});
});
chatPager.append(showOlder,pageStatus,showNewer,showLatest);
$("messages").before(chatPager);
function leaveHistory() {
  ++pageTicket;
  paging = false;
  olderPage = null;
  shownChat = "";
}
function pagingControls() {
  const messages = olderPage?.messages ?? liveDetail?.messages ?? [];
  chatPager.hidden = !olderPage && !messages[0]?.before;
  showOlder.disabled = paging || !messages[0]?.before;
  showNewer.hidden = showLatest.hidden = !olderPage;
  showNewer.disabled = paging || !messages.at(-1)?.after;
  const changed = olderPage && olderPage.tail !== liveDetail.cursor;
  const label = paging ? "Loading…" : changed ? "New messages" :
    olderPage ? "Earlier messages" : "Latest messages";
  if (pageStatus.textContent !== label) pageStatus.textContent = label;
}
async function browseChat(newer) {
  if (!liveDetail || paging) return;
  const list = olderPage?.messages ?? liveDetail.messages;
  const cursor = newer ? list.at(-1)?.after : list[0]?.before;
  if (!cursor) return;
  const id = selected, ticket = ++pageTicket, tail = olderPage?.tail ?? liveDetail.cursor;
  paging = true;
  pagingControls();
  try {
    const messages = await invoke("chat_page",{id,cursor,newer});
    if (ticket !== pageTicket || view !== "chat" || selected !== id) return;
    if (!messages.length) throw new Error("This history page is unavailable. Refresh the conversation.");
    olderPage = {messages,tail,ticket};
    showChat(liveDetail);
    const log = $("messages");
    log.scrollTop = newer ? 0 : log.scrollHeight;
  } catch(e) {
    if (ticket === pageTicket) error(e);
  } finally {
    if (ticket === pageTicket) {
      paging = false;
      pagingControls();
      const next = newer ? showNewer : showOlder;
      if (document.activeElement === document.body || chatPager.contains(document.activeElement))
        (next.disabled ? showLatest : next).focus({preventScroll:true});
    }
  }
}
function titleBar() {
  const chat = view === "chat";
  const p = chat && selectedSpace();
  const thread = chat && threadFor(selected);
  $("schedule-chat").hidden=!chat;
  $("work-toggle").hidden=view!=="detail" && (!thread || !p?.path);
  window.teamNavigate?.();
  $("contacts").hidden = !thread;
  $("breadcrumb").textContent = p?.name || "Workspace";
  $("project-settings").hidden = !p;
  let depth = 0, ancestor = thread;
  while (ancestor?.parent && depth < 8) {depth++; ancestor = threadFor(ancestor.parent);}
  $("branch").hidden = !thread || depth >= 8;
  if (!chat || chatKey !== selected) {
    leaveHistory();
    liveDetail = null;
    chatPager.hidden = true;
  }
  if (!chat) {chatKey = undefined; return;}
  $("location").textContent = thread?.title || "New chat";
  if (chatKey !== selected) {
    chatKey = selected;
    shownChat = "";
    photoObserver.disconnect();
    $("messages").replaceChildren();
    $("chat-intro").hidden = selected !== null;
    $("typing").hidden = true;
    $("team").hidden = $("chat-actions").hidden = true;
    $("chat").classList.toggle("welcome",selected === null);
    $("chat-input").value = drafts.get("chat-"+selected) || "";
    renderAttachments();
    setCoding(runDrafts.get(selected)?.active ?? (selected === null),false);
    $("chat-input").focus({preventScroll:true});
  }
  const model = p?.settings?.provider === "codex" && !p.settings.model.startsWith("acp:") ? p.settings.model : defaultModel;
  setRoute(chatModels.get(selected) ?? model,chatEfforts.get(selected));
  draftHint();
}
function showChat(detail) {
  titleBar();
  liveDetail = detail;
  pagingControls();
  window.syncContacts?.(detail);
  const p = selectedSpace();
  const empty = !detail.messages.length && !detail.tasks?.length;
  // A newly created project thread only has its folder after the snapshot
  // refresh. Bind it here without overriding an explicit switch to chat.
  if (empty && p?.path && runOrigin !== selected && !runDrafts.has(selected)) setCoding(true,false);
  $("chat").classList.toggle("welcome",empty);
  $("chat-intro").hidden = !empty;
  $("chat-title").textContent = p ? p.name : "What’s on your mind?";
  $("chat-actions").hidden = !empty || !!p?.path;
  $("team").hidden = !empty || !p?.path;
  if (p?.path && empty) {
    const s = p.settings;
    $("team").replaceChildren(...[[s.paid_advisor ? "Paid senior advisor" : "Senior advisor",s.paid_advisor || s.advisor],
      ["Orchestrator",s.model],[s.worker_model ? "Paid worker" : "Sub-agent",s.worker_model || s.agent || s.model]].map(([role,id]) => {
      const b = node("button");
      b.append(node("small",role),node("strong",pretty(id)));
      window.brandModel?.(b.querySelector("strong"),id);
      b.title = role+" · "+id+" · Edit project settings";
      b.onclick = () => openSpace(p);
      return b;
    }));
  }
  const stamp = olderPage ? "history-"+olderPage.ticket : JSON.stringify([selected, detail.cursor, detail.status, detail.tasks]);
  $("typing").hidden = detail.status !== "working";
  if (!$("typing").hidden) $("typing").textContent=pretty(detail.messages.at(-1)?.model||"ChatGPT")+" is working…";
  if (stamp !== shownChat) {
    const log = $("messages");
    const follow = !shownChat || log.scrollHeight - log.clientHeight - log.scrollTop < 90;
    shownChat = stamp;
    photoObserver.disconnect();
    const list = olderPage?.messages ?? detail.messages;
    let photos=list[0]?.priorPhotos || [];
    const messages = list.map(m=>{
      if(m.role==="user") photos=m.photos||[];
      return messageView(m,photos);
    });
    log.replaceChildren(...messages);
    for (const {id, spec} of olderPage ? [] : detail.tasks || []) {
      const draft = node("article",null,"message schedule-draft");
      const open = node("button","Review schedule","secondary");
      open.onclick = () => window.openScheduleDraft({...spec,draftId:id});
      const dismiss = node("button","Dismiss","flat");
      dismiss.onclick = () => action(async()=>{
        await invoke("dismiss_task",{id:spec.chat,draft:id});
        await refresh();
      });
      draft.append(node("strong",spec.title),node("p",titleCase(spec.cadence)+" · "+
        new Date(spec.next*1000).toLocaleString()+" · Draft"),open,dismiss);
      log.append(draft);
    }
    if (follow) log.scrollTop = log.scrollHeight;
  }
}
function noteRequest() {
  return /^(?:(?:can you|could you|please)\s+)*(?:tell|message|send a (?:message|note) to|send to)\s/i.test($("chat-input").value.trimStart());
}
function chatControls() {
  $("start-code").disabled = busy || importingPhotos || !online;
  $("plain-chat").disabled = $("start-code").disabled;
  $("run-options").disabled = busy;
  if (coding()) {
    $("chat-send").disabled = busy || importingPhotos || !online || !byId(profile)?.available;
    return;
  }
  $("chat-send").disabled = busy || importingPhotos || !online || (!noteRequest() && (!byId("codex")?.available || !$("chat-effort").value));
}
$("chat-model").onchange = () => {
  chatModels.set(selected,$("chat-model").value);
  chatEfforts.delete(selected);
  setRoute($("chat-model").value);
};
$("chat-effort").onchange = () => {
  chatEfforts.set(selected,$("chat-effort").value);
  chatControls();
};
$("chat-input").oninput = () => {
  drafts.set("chat-"+selected,$("chat-input").value);
  updateRequirements();
  chatControls();
};
$("chat-input").onkeydown = e => {
  if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) {
    e.preventDefault();
    if (e.repeat || $("chat-send").disabled) return;
    if (e.ctrlKey) window.promptQueue.enqueue();
    else $("chat-form").requestSubmit();
  }
};
$("chat-form").onsubmit = e => {
  e.preventDefault();
  if ($("chat-send").disabled) return;
  if (coding()) return submitRun();
  action(()=>submitChat(false));
};
async function submitChat(queued) {
    const source=selected, p=selectedSpace(), note=noteRequest();
    const attachments=[...(photoDrafts.get(source)||[])];
    const text = $("chat-input").value.trim() || (attachments.length?"Describe the attached images.":""), model = $("chat-model").value.trim();
    const effort=$("chat-effort").value;
    if (note && !queued) {
      const from=await invoke("route_note",{id:source,text,hasPhotos:attachments.length>0});
      if (from!==null) {
        if(drafts.get("chat-"+source)?.trim()===text) drafts.delete("chat-"+source);
        if (view==="chat" && selected===source && $("chat-input").value.trim()===text) {
          leaveHistory();
          $("chat-input").value="";
          if (!source) {
            clearNewRun();
            await navigate("chat",from);
          }
        }
        await refresh();
        return;
      }
    }
    if (!text || !model || !effort) throw new Error("Choose a model and reasoning effort and enter a message.");
    if (!queued && threadFor(source)?.status==="working")
      throw new Error("This conversation is still answering. Ctrl+Enter or right-click Send to queue the draft.");
    let id = source;
    if (!id || authorizedChats.get(id) !== model || attachments.length) {
      $("chat-sharing").textContent = (queued ? "This message will send automatically when ready while Strata is open. " : "") +
        "Messages and conversation context go to "+pretty(model)+" at "+effort+" effort via Codex." +
        (attachments.length ? " This includes "+attachments.length+" attached image(s), saved locally with the chat." : "") +
        (p?.path ? " Project instructions and source excerpts from "+p.path+" may also be shared." : "") +
        " Codex skills and MCP tools are available unless disabled in Settings. External services may charge separately. This approval applies to this chat and model until the app closes.";
      $("chat-consent").checked = false;
      if (!(await openDialog($("chat-confirm"))) || !$("chat-consent").checked) return;
    }
    if (id === null) {
      id = await invoke("create_chat",{space:null,parent:null,title:""});
      chatModels.set(id,model);
      if(attachments.length){photoDrafts.set(id,attachments);photoDrafts.delete(null);}
      chatEfforts.set(id,effort);
      chatEfforts.delete(null);
      drafts.set("chat-"+id,text);
      drafts.delete("chat-null");
      chatModels.delete(null);
      clearNewRun();
      if (view === "chat" && selected === null) await navigate("chat",id);
    }
    if (queued) {
      window.promptQueue.addChat({id,text,model,effort,attachments,note});
    } else {
      await invoke("send_chat",{id,text,model,effort,confirmed:true,photos:attachments.map(src=>src.split(",")[1])});
    }
    if(view==="chat" && selected===id) leaveHistory();
    photoDrafts.delete(id);
    renderAttachments();
    authorizedChats.set(id,model);
    if (drafts.get("chat-"+id)?.trim() === text) drafts.delete("chat-"+id);
    if (view === "chat" && selected === id && $("chat-input").value.trim() === text) $("chat-input").value = "";
    await refresh();
}
$("branch").onclick = () => newThread(threadFor(selected)?.space ?? null,selected);
$("project-settings").onclick = () => openSpace(selectedSpace());
function codingChat() {
  return projectFor(threadFor(codeSource)?.space)?.path === $("project").value.trim() ? codeSource : null;
}
function updateRequirements() {
  const input = $("chat-input");
  const n = coding() ? new Set(input.value.split("\n").map(s=>s.trim()).filter(Boolean)).size : 0;
  $("count").textContent = n ? n+" requirement"+(n===1?"":"s") : "One requirement per line";
  input.setCustomValidity(n>48 ? "Enter up to 48 distinct requirements." : "");
}
function draftHint() {
  const project = selectedSpace(), chat = threadFor(selected);
  $("chat-input").placeholder = coding() ? "Describe a change or mention @file.rs…" :
    project?.path ? "Ask about "+project.name+"…" : "Ask anything…";
  $("plain-chat").hidden = !coding();
  $("draft-hint").textContent = coding() ? (project?.path ?
    "The team works in a separate copy of this project." :
    "Choose a folder to work in a separate copy.") :
    chat?.parent ? "Subchat · Starts with up to eight messages from the parent conversation." :
    project?.path ? "Ask about your project or choose Code to make changes." :
    project ? "Chat in this group without sharing a project folder." : "Chat here, or choose Code to work in a folder.";
}
function clearNewRun() {
  runDrafts.delete(null);
  if (runOrigin===null) runOrigin=undefined;
}
function openNewChat() {
  // A blank standalone conversation starts in Code. Preserve the user's
  // mode and context when returning to unsent text or photos.
  const hasDraft = drafts.get("chat-null")?.trim() || photoDrafts.get(null)?.length;
  const alreadyHere = view==="chat" && selected===null;
  if (!hasDraft && !alreadyHere && runDrafts.get(null)?.active===false) clearNewRun();
  const ready = navigate("chat");
  if (alreadyHere && !hasDraft && !coding() && !busy && !importingPhotos) setCoding(true,false);
  $("chat-input").focus({preventScroll:true});
  return ready;
}
function rememberRun() {
  if (runOrigin!==selected) return;
  const settings = Object.fromEntries(["project","model","advisor","agent","budget","test"].map(k=>[k,$(k).value]));
  settings.limit = agentLimit;
  settings.provider = profile;
  settings.worker_model = paidWorkers() ? $("worker-model").value : null;
  settings.paid_advisor = paidAdvisor() ? $("advisor-model").value : null;
  runDrafts.set(selected,{settings,source:codeSource,active:coding()});
}
function setCoding(active,focus=true) {
  if (active && runOrigin!==selected) {
    const p = selectedSpace();
    const draft = runDrafts.get(selected);
    runOrigin=selected;
    codeSource = draft ? draft.source : p?.path ? selected : null;
    $("project").value = draft?.settings.project ?? p?.path ?? "";
    applyTeam(draft?.settings || (p?.path && p.settings) || defaultTeam());
  }
  $("start-code").setAttribute("aria-pressed",String(active));
  $("project").readOnly = $("composer").querySelector("[data-browse]").hidden = !!selectedSpace()?.path;
  $("composer").hidden = $("code-caption").hidden = $("run-options").hidden = !active;
  $("chat-route").hidden = $("add-photo").hidden = active;
  $("chat-model").required = $("chat-effort").required = !active;
  $("chat-send").title = active ? "Review and start coding run" : "Send message";
  $("chat-send").setAttribute("aria-label",$("chat-send").title);
  $("chat-input").setAttribute("aria-label",active ? "Coding requirements" : "Message");
  if(active) $("chat-input").setAttribute("aria-describedby","code-caption");
  else $("chat-input").removeAttribute("aria-describedby");
  updateRequirements();
  draftHint();
  chatControls();
  if(focus) $(active && !$("project").value ? "project" : "chat-input").focus();
}
function defaultTeam() {
  return {provider:"codex",model:defaultModel,advisor:"gpt-6.3-astra",agent:"auto",limit:4,budget:24,test:"git"};
}
function applyTeam(s) {
  $("provider").value = s.provider;
  chooseProfile();
  for (const key of ["model","advisor","agent","test","budget"]) $(key).value = s[key] ?? "";
  agentLimit = s.limit;
  $("paid-workers").checked = s.worker_model!=null;
  $("worker-model").value = s.worker_model || "";
  $("paid-advisor").checked = s.paid_advisor!=null;
  $("advisor-model").value = s.paid_advisor || "";
  $("paid-limit").value = "";
  updateRoute();
  configure(true);
}
function projectChanged() {
  const key = path => path.trim().replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
  const path = key($("project").value);
  const p = snapshot.spaces.find(s => s.path && key(s.path) === path);
  if (p) {
    if (threadFor(codeSource)?.space !== p.id) codeSource = snapshot.chats.find(c => c.space === p.id && c.main)?.id ?? null;
    $("project").value = p.path;
    applyTeam(p.settings);
  } else if (codeSource) {
    // A project-specific worker or test selection should never follow a different folder.
    codeSource = null;
    applyTeam(defaultTeam());
  }
}
$("project").onchange = projectChanged;
$("project").onkeydown = event => {
  if (event.key==="Enter" && !event.isComposing) {
    event.preventDefault();
    $("chat-input").focus();
  }
};
function openRunSettings() {
  const dialog=$("run-settings");
  $("run-error").textContent="";
  configure(true);
  if (!dialog.open) dialog.showModal();
}
$("run-options").onclick = openRunSettings;
$("run-options").setAttribute("aria-label","Run settings");
$("run-done").onclick = () => $("run-settings").close();
$("run-settings").addEventListener("invalid",openRunSettings,true);
$("composer").onsubmit = event => {
  event.preventDefault();
  if ($("run-settings").open) $("run-settings").close();
  else $("chat-input").focus();
};
$("start-code").onclick=()=>setCoding(!coding());
$("plain-chat").onclick=()=>setCoding(false);

let group = false, savingSpace = false, notesSpace = null;
function spaceError(e = "") {
  $("space-error").hidden = !e;
  $("space-error").textContent = String(e);
}
async function spaceAction(fn) {
  if (savingSpace) return;
  spaceError();
  savingSpace = true;
  $("space-save").disabled = $("space-browse").disabled = $("space-models").disabled = true;
  try {await fn();}
  catch (e) {spaceError(e);}
  finally {
    savingSpace = false;
    $("space-save").disabled = $("space-browse").disabled = $("space-models").disabled = false;
  }
}
function openSpace(p = null, asGroup = false) {
  if (savingSpace) return;
  group = p ? !p.path : asGroup;
  editing = p;
  spaceError();
  $("space-title").textContent = p ? (group ? "Group settings" : "Project settings") : (group ? "New chat group" : "Add project");
  $("space-save").textContent = p ? "Save settings" : (group ? "Create group" : "Add project");
  $("space-path").value = p?.path || "";
  $("space-name").value = p?.name || "";
  $("space-path").disabled = $("folder-selection").hidden = group || !!p;
  $("space-name").placeholder = group ? "Group name" : "Project name";
  $("space-name").required = group || !!p;
  $("space-hint").textContent = group ? "Organize conversations by topic without linking a folder." :
    p ? p.path : "A main chat will be created for your folder. Leave the name blank to use its folder name.";
  $("space-roles").hidden = !p || group;
  for (const field of all("#space-roles input, #space-roles select")) field.disabled = !p || group;
  if (p && !group) {
    for (const k of ["provider","limit","test"]) $("space-"+k).replaceChildren(...[...$(k).options].map(o=>new Option(o.text,o.value)));
    for (const k of ["provider","limit","test","model","advisor","agent","budget"]) $("space-"+k).value = p.settings[k] || "";
    $("space-mixed").checked = !!p.settings.worker_model;
    $("space-worker").value = p.settings.worker_model || "";
    $("space-paid-advisor").checked = !!p.settings.paid_advisor;
    $("space-advisor-model").value = p.settings.paid_advisor || "";
    spaceRoute();
  }
  $("space-dialog").showModal();
  $(p || group ? "space-name" : "space-path").focus();
}
function spaceRoute() {
  const id = $("space-provider").value;
  const manual = byId(id)?.manual;
  const hybrid = id === "codex" && $("space-mixed").checked;
  const senior = id === "codex" && $("space-paid-advisor").checked;
  const paid = hybrid || senior || id === "openrouter";
  $("space-mixed-option").hidden = id !== "codex" || (!byId("openrouter") && !paid);
  $("space-models").hidden = $("space-models-status").hidden = $("space-paid-hint").hidden = !paid;
  if (paid) paidCatalog.load();
  $("space-worker-field").hidden = $("space-worker").disabled = !hybrid;
  $("space-worker").required = hybrid;
  $("space-advisor-field").hidden = senior;
  $("space-paid-advisor-field").hidden = $("space-advisor-model").disabled = !senior;
  $("space-advisor-model").required = senior;
  $("space-agent-field").hidden = !!manual || hybrid;
  $("space-limit").disabled = !!manual || paid || (id==="codex" && linkedFields("space-"));
  if ($("space-limit").disabled) $("space-limit").value = 1;
  for (const key of ["model","advisor","agent"]) {
    const el = $("space-"+key);
    el.disabled = !!manual || (key === "agent" && hybrid) || (key === "advisor" && senior);
    if (id === "codex" || id === "openrouter") modelChoices(el,id === "codex" ? "codex-models" : "model-list");
    else modelChoices(el,null);
  }
}
$("space-provider").onchange = () => {
  const id = $("space-provider").value, s = editing.settings;
  const revert = id === s.provider;
  const defaults = byId(id)?.manual ? ["manual","manual","manual"] : routes.get(id) || ["","",""];
  ["model","advisor","agent"].forEach((key,i) => $("space-"+key).value = revert ? s[key] : defaults[i]);
  $("space-limit").value = revert ? s.limit : 4;
  $("space-mixed").checked = revert && !!s.worker_model;
  $("space-paid-advisor").checked = revert && !!s.paid_advisor;
  $("space-worker").value = revert ? s.worker_model || "" : "";
  $("space-advisor-model").value = revert ? s.paid_advisor || "" : "";
  spaceRoute();
};
for (const id of ["space-mixed","space-paid-advisor"]) $(id).onchange = () => {
  if (!$("space-mixed").checked && !$("space-paid-advisor").checked) $("space-limit").value = editing.settings.limit;
  spaceRoute();
  if ($(id).checked) $(id === "space-mixed" ? "space-worker" : "space-advisor-model").focus();
};
$("space-browse").onclick = () => spaceAction(async () => {
  const path = await invoke("browse");
  if (!path) return;
  $("space-path").value = path;
  if (!$("space-name").value.trim()) $("space-name").value = basename(path).slice(0,100);
});
$("space-form").onsubmit = event => {
  event.preventDefault();
  spaceAction(async () => {
    const path = group ? "" : $("space-path").value.trim();
    const name = $("space-name").value.trim() || basename(path).slice(0,100);
    if (!name || (!group && !path)) throw new Error("Choose a folder or enter a group name.");
    if (!editing) {
      const id = await invoke("create_space",{name,path});
      closed.delete(id);
      $("space-dialog").close();
      await refresh();
      const main = snapshot.chats.find(c => c.space === id && c.main);
      if (main) await navigate("chat",main.id);
      else if (group) newThread(id,null);
      return;
    }
    const {id} = editing;
    let settings = editing.settings;
    if (!group) {
      const val = k => $("space-"+k).value.trim();
      const model = val("model");
      const mixedRoute = val("provider") === "codex" && $("space-mixed").checked;
      const senior = val("provider") === "codex" && $("space-paid-advisor").checked;
      settings = {provider:val("provider"), model, advisor:val("advisor") || model, agent:val("agent") || model,
        paid_advisor:senior ? val("advisor-model") : null,
        worker_model:mixedRoute ? val("worker") : null, limit:Number(val("limit")), budget:Number(val("budget")), test:val("test")};
    }
    await invoke("save_space",{id,name,settings});
    if (view === "chat" && selectedSpace()?.id === id) {
      chatModels.delete(selected);
      chatEfforts.delete(selected);
    }
    for(const draft of runDrafts.values()) {
      if(threadFor(draft.source)?.space===id) draft.settings={...settings,project:draft.settings.project};
    }
    if (threadFor(codeSource)?.space===id) applyTeam(settings);
    $("space-dialog").close();
    await refresh();
  });
};
$("project-notes").onclick = () => {
  if (savingSpace) return;
  notesSpace = editing.id;
  $("space-dialog").close();
  $("notes-project").value = editing.path;
  navigate("notes");
  action(loadNotes);
};
$("back-project").onclick = () => {
  const main = snapshot.chats.find(c => c.space === notesSpace && c.main);
  navigate("chat",main?.id ?? null);
};
$("new-project").onclick = $("open-project").onclick = () => openSpace();
$("group-chat").onclick = () => openSpace(null,true);
all("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());
let masterLoaded = false;
$("settings").onclick = async () => {
  $("preferences").showModal();
  if (masterLoaded) return;
  $("master-status").textContent = "Loading…";
  try {
    $("master").value = await invoke("master");
    $("master").disabled = $("master-save").disabled = false;
    masterLoaded = true;
    $("master-status").textContent = "";
  } catch (e) { $("master-status").textContent = String(e); }
};
$("master").oninput = () => $("master-status").textContent = "Unsaved changes";
$("master-form").onsubmit = async e => {
  e.preventDefault();
  if (!masterLoaded || $("master-save").disabled) return;
  const text = $("master").value;
  $("master-save").disabled = true;
  try {
    await invoke("save_master",{text});
    if (text === $("master").value) $("master-status").textContent = "Saved locally";
  } catch (e) { $("master-status").textContent = String(e); }
  finally { $("master-save").disabled = false; }
};
function planWindow(win) {
  if (!win.minutes) return "Usage";
  if (win.minutes === 10080) return "Weekly";
  return win.minutes % 1440 === 0 ? win.minutes / 1440 + " days" : win.minutes % 60 === 0 ? win.minutes / 60 + "h" : win.minutes + "m";
}
async function refreshPlan() {
  if (checking || document.hidden) return;
  checking = $("refresh-plan").disabled = true;
  const summary = $("plan-summary"), panel = $("plan-detail");
  try {
    const {plan,eligible,reason,windows,models,efforts} = await invoke("plan_usage");
    const label = plan ? "ChatGPT "+(plan.toLowerCase().replace(/[_ -]/g,"") === "promax" ? "Pro Max" : titleCase(plan)) : "ChatGPT";
    $("plan-name").textContent = label;
    $("codex-models").replaceChildren(...models.map(id=>new Option(id,id)));
    updateRoutes(models,efforts);
    summary.replaceChildren();
    panel.replaceChildren(node("h2",label));
    const labels = [];
    for (const w of windows) {
      const name = planWindow(w);
      const label = node("span",null,"meter-label");
      label.append(node("span",name),node("span",w.used+"% used"));
      const bar = node("progress");
      bar.max = 100;
      bar.value = w.used;
      bar.setAttribute("aria-label",name + " usage");
      summary.append(label,bar);
      const reset = w.reset ? " · Resets "+new Date(w.reset*1000).toLocaleString() : "";
      panel.append(node("p",name+" · "+w.used+"% used"+reset), bar.cloneNode(true));
      labels.push(name+" "+w.used+"%");
    }
    summary.title = labels.join(" · ") + (eligible ? "" : " · "+reason);
    if (!windows.length) summary.append(node("span","Limits unavailable"));
    if (!eligible) summary.append(node("span","Check plan access","plan-error"));
    $("mini-usage").textContent = labels.join(" · ") || "Usage unavailable";
    if (reason) panel.append(node("p",reason));
    panel.append(node("p","Checked via Codex at "+new Date().toLocaleTimeString()+". Only reported windows are shown.","hint"));
  } catch (e) {
    summary.textContent = "Plan unavailable · Retry";
    $("mini-usage").textContent = "Usage unavailable";
    panel.replaceChildren(node("h2","ChatGPT plan unavailable"),node("p",String(e)));
  } finally {checking = $("refresh-plan").disabled = false;}
}
$("plan-summary").onclick = $("mini-usage").onclick = () => {navigate("usage");refreshPlan();};
$("refresh-plan").onclick = refreshPlan;
setInterval(refreshPlan,180000);
document.addEventListener("visibilitychange",()=>{if (!document.hidden) refreshPlan();});
titleBar();
refresh();
refreshPlan();


var workTicket=0;
async function loadWork(before=null){
  const id=selected, list=$("work-list"),ticket=++workTicket;
  if(!before) list.replaceChildren(node("p","Checking local worktrees…"));
  try {
    const runs=await invoke("chat_work",{id,before});
    if(view!=="chat"||id!==selected||ticket!==workTicket||$("work-side").hidden)return;
    if(!before)list.replaceChildren();
    $("more-work")?.remove();
    if(!runs.length&&!before) list.append(node("p","No coding runs yet. Choose Code in this chat to start one."));
    for(const r of runs){
      const row=node("article");
      const open=node("button",r.title,"flat");
      open.onclick=()=>navigate("detail",r.id);
      row.append(node("small","#"+r.id+" · "+titleCase(r.status)+" · "+(r.folder?"Folder copy":r.base)),open);
      for(const t of r.paths){
        const details=node("details");
        const branch=t.branch;
        const label=r.folder?"Snapshot":branch?.name || (branch?"Detached":"Unavailable");
        details.append(node("summary",t.kind+" · "+label),node("p",t.path,"hint"));
        if(branch?.name) details.append(node("p",branch.upstream ? "Tracking "+branch.upstream+" "+(branch.tracking||"· Synced locally"):"No tracking branch","hint"));
        row.append(details);
      }
      list.append(row);
    }
    if(runs.length===20){
      const b=node("button","Earlier runs","secondary");b.id="more-work";b.onclick=()=>loadWork(runs.at(-1).id);list.append(b);
    }
  }catch(e){if(ticket===workTicket)list.replaceChildren(node("p",String(e)));}
}
