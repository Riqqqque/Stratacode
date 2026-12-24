"use strict";
(() => {
  const page = $("schedules");
  const repeats = {once:"Once", hourly:"Hourly", daily:"Daily", weekdays:"Weekdays", weekly:"Weekly"};
  const dateTime = new Intl.DateTimeFormat(undefined, {month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"});
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const when = seconds => seconds > 0 ? dateTime.format(seconds * 1000) : "No time set";
  const group = (tag, style, ...children) => {
    const el = node(tag,null,style);
    el.append(...children);
    return el;
  };
  const button = (text, fn, style="flat", glyph) => {
    const el = node("button",text,style);
    el.type = "button";
    el.onclick = fn;
    if (glyph) el.prepend(icon(glyph));
    return el;
  };
  function modal(id,title) {
    const d = node("dialog",null,"schedule-modal");
    d.id = id;
    d.setAttribute("aria-labelledby", id+"-title");
    const label = node("h2",title);
    label.id = id+"-title";
    const x = button("",()=>d.close(),"icon","x");
    x.setAttribute("aria-label","Close");
    d.append(group("div","between",label,x));
    document.body.append(d);
    return d;
  }
  function field(tag,id,props={}) {
    return Object.assign(node(tag),{id:"schedule-"+id},props);
  }
  const labelled = (title,el) => group("label","schedule-field",node("span",title),el);
  function choice(id,options) {
    const el = field("select",id);
    for (const [value,text] of Object.entries(options)) el.add(new Option(text,value));
    return el;
  }
  function chatName(chat) {
    const c = threadFor(chat), p = projectFor(c?.space);
    if (!c) return "Chat #"+chat;
    return (p ? p.name+" / " : "") + c.title + " · #"+chat;
  }
  function localInput(seconds) {
    const d = new Date(seconds*1000);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  function statusLabel(s) {
    return s ? titleCase(String(s).replaceAll("_"," ")) : "No runs yet";
  }
  const running = s => ["running","working","queued","pending"].includes(s);
  const failed = s => /error|fail|block|interrupt|miss|denied|skip/i.test(s||"");
  function state(s) {
    const el = node("span",statusLabel(s),"schedule-state");
    if (failed(s)) el.dataset.tone = "issue";
    else if (s) el.dataset.tone = "live";
    return el;
  }
  const create = button("New task",()=>openEditor({}),"primary","plus");
  create.id = "new-schedule";
  const reload = button("",()=>load(true),"icon","reload");
  reload.title = "Refresh tasks and Windows status";
  reload.setAttribute("aria-label",reload.title);
  const hostToggle = button("Enable",toggleHost,"secondary");
  hostToggle.id = "schedule-background";
  const hostName = node("strong","Checking background access…"), hostReason = node("p");
  const hostCard = group("div","schedule-host",icon("clock"),group("div","",hostName,hostReason),hostToggle);
  const hostInfo = node("details",null,"schedule-info");
  hostInfo.append(node("summary","How unattended runs work"),node("p",
    "Keep Stratacode open or enable Windows Task Scheduler for a hidden check each minute while you’re signed in. Keep the PC awake and online. Codex must have a valid ChatGPT sign-in and included usage. Folder access, Windows policies or provider limits can still block a run. Check History for the result."));
  const tabs = group("div","schedule-filters");
  const search = field("input","find",{type:"search",placeholder:"Find a task…",maxLength:160});
  search.setAttribute("aria-label","Search scheduled tasks");
  const rows = node("div",null,"schedule-list");
  const notice = node("p",null,"schedule-notice");
  notice.setAttribute("role","status");
  const pitch = node("p","Ask in any chat to set up a task, or write instructions here. Times use "+zone+".");
  page.append(group("div","between",node("h1","Scheduled tasks"),group("div","schedule-tools",reload,create)),pitch,
    hostCard,hostInfo,group("div","schedule-bar",tabs,search),notice,rows);
  let tasks=[], host=null, filter="All", updating=false, ticket=0, stamp="", timer;
  const finished=t=>!t.enabled && t.cadence==="once" && t.last_status==="complete";
  const filters = {All:()=>true,Active:t=>t.enabled||running(t.last_status),Paused:t=>!t.enabled&&!running(t.last_status)&&!finished(t),Completed:finished,"Needs attention":t=>failed(t.last_status)};
  for (const name of Object.keys(filters)) {
    const el = button(name,()=>{filter=name;render();});
    el.dataset.filter = name;
    tabs.append(el);
  }
  search.oninput = render;
  function feedback(text,issue=false) {
    notice.textContent = text;
    notice.classList.toggle("issue",issue);
  }
  function showHost() {
    hostName.textContent = !host ? "Windows status unavailable" :
      host.enabled ? "Runs while Stratacode is closed" : "Runs while Stratacode is open";
    hostReason.textContent = host?.reason || (host?.enabled ?
      "Windows checks every minute while you’re signed in." : "Enable Windows Task Scheduler to check for tasks when the app is closed.");
    hostToggle.disabled = !host || updating;
    hostToggle.textContent = host?.enabled ? "Disable" : "Enable background";
    hostToggle.setAttribute("aria-pressed",String(!!host?.enabled));
    hostCard.classList.toggle("enabled",!!host?.enabled);
  }
  function render() {
    rows.replaceChildren();
    const term = search.value.trim().toLowerCase();
    for (const b of tabs.children) {
      const name = b.dataset.filter;
      b.setAttribute("aria-pressed",String(name===filter));
      const count = tasks.filter(filters[name]).length;
      b.textContent = name+(count?" "+count:"");
    }
    const visible = tasks.filter(t=>filters[filter](t) &&
      [t.title,t.prompt,chatName(t.chat),t.model].some(v=>String(v).toLowerCase().includes(term)));
    visible.sort((a,b)=>Number(b.enabled)-Number(a.enabled)||a.next-b.next||a.id-b.id);
    for (const t of visible) {
      const title = node("strong",t.title);
      const paused=!t.enabled&&!running(t.last_status)&&!finished(t);
      const badge = node("span",paused ? "Paused" : repeats[t.cadence],"schedule-tag");
      badge.classList.toggle("paused",paused);
      const destination = button(chatName(t.chat),()=>navigate("chat",t.chat),"schedule-link",t.kind==="code"?"code":"bubble");
      destination.title = "Open "+chatName(t.chat);
      const preview = node("p",t.prompt,"schedule-preview");
      const timing = node("time",t.enabled ? when(t.next) : repeats[t.cadence]);
      const result = state(t.last_status);
      result.title = t.last_at ? when(t.last_at) : "";
      const controls = group("div","schedule-tools");
      const now = button("Run now",()=>operate("schedule_now",{id:t.id},"Run requested. Check History for its result."),"flat","arrow");
      now.disabled = running(t.last_status);
      now.title = "Run once using your ChatGPT subscription";
      const toggle = button(t.enabled?"Pause":finished(t)?"Reschedule":"Resume",()=>{
        if (finished(t) || (!t.enabled && t.cadence==="once" && t.next*1000<=Date.now())) return openEditor({...t,enabled:true,next:null});
        return operate("schedule_toggle",{id:t.id,enabled:!t.enabled},t.enabled?"Task paused.":"Task resumed.");
      });
      toggle.disabled=!t.enabled && running(t.last_status);
      const edit = button("Edit",()=>openEditor(t),"flat","sliders");
      const remove = button("Delete",()=>confirmDelete(t),"flat schedule-danger");
      controls.append(now,toggle,edit,button("History",()=>history(t)),remove);
      const card = group("article","schedule-card",
        group("div","schedule-description",group("div","schedule-line",title,badge),destination,preview),
        group("div","schedule-times",node("small",t.enabled?"Next run":"Frequency"),timing,result),
        controls);
      card.dataset.schedule = t.id;
      if (t.waiting) card.append(node("p",t.waiting,"schedule-wait"));
      if (failed(t.last_status) && t.last_result) card.append(node("p",t.last_result,"schedule-issue"));
      rows.append(card);
    }
    if (!visible.length) {
      const empty = group("div","schedule-empty",icon("clock"),node("h2",tasks.length?"No matching tasks":"Set up your first task"));
      empty.append(node("p",tasks.length ? "Change the filter or search term." : "Try “Every weekday at 9 AM, review this project and summarize the next three priorities.”"));
      rows.append(empty);
    }
  }
  async function load(includeHost=false) {
    if (view!=="schedules") return;
    const n = ++ticket;
    if (!stamp) rows.textContent="Loading tasks…";
    if (includeHost) {
      hostToggle.disabled=true;
      invoke("schedule_host").then(data=>{host=data;showHost();}).catch(e=>{host=null;showHost();hostReason.textContent=String(e);});
    }
    try {
      const data = await invoke("schedule_list");
      if (n!==ticket) return;
      const key=JSON.stringify(data);
      if (stamp!==key || includeHost) {stamp=key;tasks=data;render();}
      if (notice.dataset.listError) {delete notice.dataset.listError;feedback("");}
    } catch(e) {
      if (n===ticket) {if (!stamp) rows.textContent=""; feedback(String(e),true);notice.dataset.listError="1";}
    } finally {
      if (n===ticket) {
        clearTimeout(timer);
        if (view==="schedules"&&!document.hidden) timer=setTimeout(()=>load(false),tasks.some(t=>running(t.last_status))?3500:15000);
      }
    }
  }
  async function operate(cmd,args,message) {
    if (updating) return;
    updating=true;
    rows.inert=true;
    create.disabled=reload.disabled=hostToggle.disabled=true;
    try {
      await invoke(cmd,args);
      feedback(message);
      await Promise.all([load(cmd==="schedule_enable"),refresh()]);
    } catch(e) {feedback(String(e),true);}
    finally {updating=false;rows.inert=false;create.disabled=reload.disabled=false;showHost();}
  }
  function toggleHost() {
    if (host) return operate("schedule_enable",{enabled:!host.enabled},host.enabled?"Background checks disabled.":"Windows background checks enabled.");
  }
  const confirm = modal("schedule-delete","Delete scheduled task?");
  const removeInfo=node("p");
  const erase=button("Delete task",()=>{confirm.close();operate("schedule_delete",{id:removeId},"Task deleted.");},"secondary schedule-danger");
  let removeId;
  confirm.append(removeInfo,group("div","actions",button("Keep task",()=>confirm.close()),erase));
  function confirmDelete(task) {
    removeId=task.id;
    removeInfo.textContent="Delete “"+task.title+"” and stop future runs? This won’t undo work already started.";
    confirm.showModal();
  }
  const past=modal("schedule-history","Run history");
  const pastTitle=node("p"), events=node("div",null,"schedule-events");
  past.append(pastTitle,events);
  let historyId;
  async function history(task) {
    historyId=task.id;
    pastTitle.textContent=task.title;
    events.textContent="Loading…";
    past.showModal();
    try {
      const data=await invoke("schedule_history",{id:task.id});
      if (historyId!==task.id||!past.open) return;
      events.replaceChildren();
      if (!data.length) events.textContent="No runs yet.";
      for (const item of data) {
        const row=group("article","schedule-event",group("div","between",state(item.status),node("time",when(item.at))),node("p",item.result||""));
        row.append(button(item.run?"Open coding run":"Open chat",()=>{past.close();navigate(item.run?"detail":"chat",item.run||task.chat);},"flat","arrow"));
        events.append(row);
      }
    } catch(e) {events.textContent=String(e);}
  }

  const editor = modal("schedule-editor","New scheduled task");
  const title = field("input","title",{required:true,maxLength:100,placeholder:"Morning project review"});
  const prompt = field("textarea","prompt",{required:true,rows:4,maxLength:8000,placeholder:"Describe what to do each time and how you want the result delivered."});
  const chat = choice("target",{}), kind = choice("kind",{chat:"Chat response",code:"Coding run"});
  const model = field("select","model",{required:true});
  const effort = field("select","effort",{required:true});
  const effortField=labelled("Reasoning effort",effort);
  function route(id,level) {
    const ids=new Set([id,...liveEfforts.keys()]);
    model.replaceChildren(...Array.from(ids,m=>new Option(pretty(m),m)));
    model.value=id;
    loadEfforts(effort,id,level);
  }
  const cadence = choice("cadence",repeats);
  const next = field("input","next",{type:"datetime-local",required:true,max:"2099-12-31T23:59"});
  const enabled = field("input","enabled",{type:"checkbox"});
  const newInput = field("input","new-input",{type:"checkbox"});
  const inputOption = group("label","check",newInput,node("span","After the first run, repeat only for new messages from me or another chat."));
  inputOption.title="Checked locally before using your plan. Skips appear in History. Saving changes, Run now and retries after failures bypass this check. File changes alone won’t trigger it.";
  const unattended = field("input","background-opt",{type:"checkbox"});
  const backgroundOpt=group("label","check",unattended,node("span","Enable Windows checks for all tasks while the app is closed and I’m signed in."));
  const suite=choice("test",tests);
  const permission=labelled("Checks allowed without another prompt",suite);
  const timing = node("p",null,"hint");
  const details = node("p",null,"hint");
  const warning = node("p",null,"schedule-notice issue");
  warning.setAttribute("role","alert");
  const save = button("Create task",null,"primary");
  save.id="schedule-save";
  save.type="submit";
  const cancel = button("Cancel",()=>editor.close());
  const form = group("form","schedule-form",
    labelled("Task name",title),
    group("div","schedule-fields",labelled("Conversation",chat),labelled("Action",kind)),
    labelled("Instructions for every run",prompt),
    group("div","schedule-fields",labelled("First or next run",next),labelled("Repeat",cadence)),
    timing,group("div","schedule-fields",labelled("ChatGPT model",model),effortField,permission),details,
    group("label","check",enabled,node("span","Enable scheduled runs using included ChatGPT usage.")),
    inputOption,backgroundOpt,
    warning,group("div","actions",cancel,save));
  form.autocomplete="off";
  editor.append(form);
  let editId=null, saving=false;
  function selectedProject() {
    return projectFor(threadFor(Number(chat.value))?.space);
  }
  function describe() {
    const project=selectedProject();
    const coding=kind.value==="code";
    inputOption.hidden=coding || cadence.value==="once";
    permission.hidden=!coding;
    effortField.hidden=coding;
    effort.disabled=coding || !liveEfforts.has(model.value);
    backgroundOpt.hidden=!enabled.checked || !!host?.enabled;
    const setup=project?.settings;
    const available=project?.path && setup?.provider==="codex" && !reviewAccount(setup);
    kind.options[1].disabled=!available;
    model.disabled=coding;
    if (coding) model.value=setup?.model||defaultModel;
    details.textContent=coding ? (available ?
      (suite.value==="git" ? "Uses the project team in an isolated copy. Checks the diff only." :
       "Only for trusted projects. Tests can run generated code with your Windows user permissions, including access outside the project. No elevation or publishing.") :
      "Select a project chat with a subscription-only Codex team, or choose a chat response.") :
      "Replies here through Codex. The model receives your Master instruction, recent messages and any project instructions and excerpts. No paid API fallback."+
      (available?"":" Coding runs require a project with subscription-only Codex roles.");
    if(!coding && !effort.value) details.textContent="Select a supported model and effort. If no choices appear, refresh your ChatGPT plan.";
    save.disabled=saving || (coding ? !available : !effort.value);
    const d=new Date(next.value);
    const valid=Number.isFinite(d.valueOf());
    const weekday=valid?d.toLocaleDateString(undefined,{weekday:"long"}):"";
    timing.textContent=zone+(valid?" · "+weekday+" · "+d.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}):"");
  }
  function useTeam() {
    const project=selectedProject();
    if (!project?.path || project.settings.provider!=="codex" || reviewAccount(project.settings)) kind.value="chat";
    route(project?.settings.provider==="codex" ? project.settings.model : defaultModel);
    describe();
  }
  chat.onchange=kind.onchange=useTeam;
  model.onchange=()=>{loadEfforts(effort,model.value);describe();};
  effort.onchange=describe;
  document.addEventListener("model-list-updated",()=>{
    if(editor.open){route(model.value,effort.value||undefined);describe();}
  });
  next.oninput=cadence.onchange=suite.onchange=enabled.onchange=describe;
  editor.oncancel=e=>{if (saving) e.preventDefault();};
  let sourceDraft=null,editVersion=null;
  function openEditor(task) {
    if (editor.open||saving) return;
    sourceDraft=task.draftId ? {id:task.chat,draft:task.draftId} : null;
    editId=task.id||null;
    editVersion=task.updated??null;
    $("schedule-editor-title").textContent=editId?"Edit scheduled task":"New scheduled task";
    save.textContent=editId?"Save changes":"Create task";
    title.value=task.title||"";
    prompt.value=task.prompt||"";
    chat.replaceChildren(new Option("New standalone chat",""));
    for (const c of snapshot.chats) chat.add(new Option(chatName(c.id),c.id));
    chat.value=task.chat || "";
    if (task.chat && !chat.value) {
      chat.add(new Option("Conversation unavailable",task.chat));
      chat.value=task.chat;
    }
    kind.value=task.kind || "chat";
    const config=selectedProject()?.settings;
    route(task.model || (config?.provider==="codex" ? config.model : defaultModel),task.effort);
    cadence.value=Object.hasOwn(repeats,task.cadence)?task.cadence:"once";
    next.value=localInput(task.next || Math.ceil(Date.now()/60000+10)*60);
    enabled.checked=task.enabled??true;
    newInput.checked=task.new_input_only??false;
    suite.value=task.test||"git";
    unattended.checked=!editId && !host?.enabled;
    warning.textContent="";
    describe();
    editor.showModal();
    title.focus();
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if (saving||save.disabled) return;
    const time=Math.floor(new Date(next.value).getTime()/1000);
    if (!title.value.trim()||!prompt.value.trim()||!model.value.trim()) {
      warning.textContent="Enter the task name, instructions and a model.";return;
    }
    if (!Number.isFinite(time)||localInput(time)!==next.value) {
      warning.textContent="Choose a valid date and time in "+zone+".";return;
    }
    if (enabled.checked && time*1000<=Date.now()) {
      warning.textContent="Choose a future start time.";next.focus();return;
    }
    if (cadence.value==="weekdays" && [0,6].includes(new Date(next.value).getDay())) {
      warning.textContent="Choose a Monday to Friday start date.";next.focus();return;
    }
    const task={id:editId, updated:editVersion, title:title.value.trim(), prompt:prompt.value.trim(), kind:kind.value, model:model.value.trim(),
      test:kind.value==="code"?suite.value:"git",draft:sourceDraft?[sourceDraft.id,sourceDraft.draft]:null,
      effort:kind.value==="code"?null:effort.value, new_input_only:!inputOption.hidden && newInput.checked,
      chat:Number(chat.value), next:time, cadence:cadence.value, enabled:enabled.checked};
    saving=true;
    editor.inert=true;
    warning.textContent="";
    try {
      if (!backgroundOpt.hidden && unattended.checked) {
        try {
          await invoke("schedule_enable",{enabled:true});
          host={enabled:true,reason:""};
          showHost();
          backgroundOpt.hidden=true;
        } catch (e) {
          warning.textContent=String(e)+" Uncheck Windows checks to run only while the app is open.";
          return;
        }
      }
      if (!task.chat) {
        task.chat=await invoke("create_chat",{space:null,parent:null,title:task.title});
        chat.add(new Option(task.title,task.chat));
        chat.value=task.chat;
        await refresh();
      }
      await invoke("schedule_save",{task});
      editor.close();
      filter="All";
      search.value="";
      feedback(editId?"Changes saved.":"Scheduled task saved.");
      if (view!=="schedules") await navigate("schedules");
      else await load(true);
    } catch(e) {warning.textContent=String(e);}
    finally {saving=false;editor.inert=false;}
  };
  window.openScheduleDraft=task=>openEditor({...task,id:null});
  $("schedule-chat").onclick=()=>openEditor(coding() && $("project").value.trim() ?
    {chat:codingChat(),kind:"code",test:$("test").value,prompt:$("chat-input").value.trim()} :
    {chat:selected,model:$("chat-model").value,effort:$("chat-effort").value,prompt:$("chat-input").value.trim()});
  function visibility() {
    clearTimeout(timer);
    if (!page.hidden && !document.hidden) load(true);
  }
  new MutationObserver(visibility).observe(page,{attributes:true,attributeFilter:["hidden"]});
  document.addEventListener("visibilitychange",visibility);
  window.__TAURI__.event.listen("task-change",()=>refresh()).catch(error);
  window.__TAURI__.event.listen("task-error",()=>error("Scheduled tasks could not be checked. Open Scheduled tasks to review status.")).catch(error);
})();
