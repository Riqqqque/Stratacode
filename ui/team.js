"use strict";
(() => {
  const panel = $("work-side"), root = $("team-view"), toggle = $("work-toggle");
  const teamTab = $("team-tab"), branches = $("branches-tab");
  const context = () => view + ":" + selected;
  let scope, chosen = null, actor = null, ticket = 0, stamp = "", data, turnTicket = 0;
  const name = model => model === "auto" ? "Auto · Assigned per task" : model === "manual" ? "Manual exchange" : pretty(model || "Project default");
  const button = (label, fn, cls="flat") => {
    const b = node("button", label, cls);
    b.type="button"; b.onclick = fn; return b;
  };
  const info = s => node("p",s,"team-note");
  const label = (turn, old) => {
    const status = {replied:"Replied", working:"Working", unavailable:"No history",
      stopped:"Stopped", superseded:"Superseded", waiting:"Awaiting reply"}[turn.state];
    return old && turn.state === "replied" ? "Earlier reply" : status;
  };
  function reset() {
    ++ticket; ++turnTicket; ++workTicket;
    stamp=""; chosen=null; actor=null; data=null;
    root.replaceChildren(); $("work-list").replaceChildren();
  }
  function close(focus) {
    reset(); panel.hidden=true; toggle.setAttribute("aria-expanded","false");
    if (focus && !toggle.hidden) toggle.focus();
  }
  function tab(useTeam) {
    ++ticket; ++turnTicket; ++workTicket; stamp=""; actor=null;
    teamTab.setAttribute("aria-pressed",String(useTeam));
    branches.setAttribute("aria-pressed",String(!useTeam));
    root.hidden=!useTeam; $("branch-view").hidden=useTeam;
    panel.scrollTop=0;
    if (useTeam) reload();
    else loadWork();
  }
  function open() {
    reset(); scope=context(); panel.hidden=false; toggle.setAttribute("aria-expanded","true");
    branches.hidden=view!=="chat";
    tab(true);
  }
  window.teamNavigate=()=>{
    if (panel.hidden) return;
    if (toggle.hidden) close(false);
    else if (scope!==context()) open();
  };
  function roster(d) {
    const calls=d?.turns||[], cfg=d || selectedSpace()?.settings || {};
    const list=[
      {key:"senior",title:cfg.paid_advisor?"Paid senior advisor":"Senior advisor",model:cfg.paid_advisor||cfg.advisor,icon:"sliders",
       note:"Takes hard assignments, escalations and repairs. The final review has its own conversation.",
       calls:calls.filter(t=>t.senior||t.role==="Senior repair"||t.role==="Senior routing")},
      {key:"lead",title:"Orchestrator",model:cfg.model,icon:"route",
       note:"Plans the work, assigns workers and orders dependent tasks. A small copy edit can skip planning.",
       calls:calls.filter(t=>t.role==="Orchestrator")}
    ];
    const workers=d?.items || [];
    if(!workers.length) list.push({key:"default",title:"Sub-agent",icon:"code",
      model:cfg.worker_model||cfg.agent||cfg.model,note:"The default worker for new coding runs.",calls:[]});
    const slots=new Map();
    for(const item of workers){
      const slot=d.requested ? ((item.id-1)%d.requested)+1 : item.id;
      if(!slots.has(slot))slots.set(slot,[]);
      slots.get(slot).push(item);
    }
    for(const [slot,items] of slots) {
      const turns=calls.filter(t=>items.some(i=>i.id===t.item));
      const item=items.find(i=>i.id===turns.at(-1)?.item)||items[0];
      list.push({key:"item-"+slot,title:"Worker "+slot,icon:"code",item,
        model:turns.at(-1)?.model||item.model||cfg.worker_model||cfg.agent||cfg.model,note:items.map(i=>i.text).join(" · "),calls:turns});
    }
    for(const role of new Set(calls.map(t=>t.role).filter(role=>/^Specialist \d+$/.test(role)))){
      const turns=calls.filter(t=>t.role===role);
      list.push({key:"specialist-"+role.split(" ")[1],title:role,icon:"test",
        model:turns.at(-1).model,note:"Checks one part of the task and reports findings to the team.",calls:turns});
    }
    const reviews=calls.filter(t=>t.role==="Independent review");
    list.push({key:"review",title:"Independent review",icon:"test",
      model:reviews.at(-1)?.model||cfg.paid_advisor,note:"After automated checks, a fresh reviewer checks the integrated changes against every requirement. A rejection can trigger senior repair and another independent review.",calls:reviews});
    return list;
  }
  function row(member) {
    const latest=member.calls.at(-1), item=member.item;
    const line=button(null,()=>{actor=member.key;stamp="";render();$("team-back")?.focus();},"agent-row");
    line.dataset.agent=member.key;
    const symbol=node("span",null,"team-icon");symbol.append(icon(member.icon));
    const copy=node("span",null,"agent-title");
    copy.append(node("strong",member.title),node("small",member.model?name(member.model):"Fresh verification after checks"));
    window.brandModel?.(copy.querySelector("small"),member.model);
    if(item) copy.append(node("small",item.text,"task-caption"));
    const state=member.calls.find(t=>t.state==="working"||t.state==="waiting")||latest;
    const status=state?label(state,state.revision!==data.revision):
      item ? titleCase(item.status) : member.key==="senior"?"On call":member.key==="review"?"Separate":data?"No calls":"Default";
    const flag=node("small",status,"turn-flag");flag.dataset.state=state?.state||"";
    line.append(symbol,copy,flag,icon("chevron"));line.title=member.note;
    return line;
  }
  function listMembers(members) {
    const picker=node("div",null,"team-run");
    if (data) {
      if(view==="chat") {
        const select=node("select");select.id="team-run";select.setAttribute("aria-label","Coding run");
        for(const run of data.runs)select.add(new Option("#"+run.id+" · "+run.title,run.id));
        select.value=String(data.id);
        select.onchange=()=>{chosen=Number(select.value);actor=null;stamp="";root.replaceChildren(info("Loading team…"));reload();};
        picker.append(select);
      } else picker.append(node("strong","Run #"+data.id));
      const line=node("div",null,"team-line");
      line.append(node("span",titleCase(data.status)),node("span",data.turns.length+" / "+data.budget+" calls"));
      picker.append(line);
      if(view==="chat") picker.append(button("Open run",()=>navigate("detail",data.id),"team-link"));
    } else picker.append(node("strong","Project team"),info("Start a coding run to see assignments and replies here."));
    const frag=document.createDocumentFragment();
    frag.append(picker);
    for(const member of members) {
      if(member.key==="item-1"||member.key==="default")frag.append(node("h3","Sub-agents","team-heading"));
      if(member.key==="review")frag.append(node("h3","Final check","team-heading"));
      frag.append(row(member));
    }
    frag.append(info("Select a role to read its messages. Replies appear when a call finishes. An escalated call is shown under both its worker and the senior advisor."));
    if(data?.error)frag.append(info(data.error));
    root.replaceChildren(frag);
  }
  function disclosure(title,text) {
    const d=node("details",null,"turn-raw");
    d.append(node("summary",title),node("pre",text));return d;
  }
  function response(text) {
    const body=node("div",null,"turn-response");
    let parsed;
    try {parsed=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,""));} catch {}
    if(Array.isArray(parsed?.items)) {
      for(const [section,items] of [["Item",parsed.items],["Instruction",parsed.instructions]]) {
        if (!Array.isArray(items)) continue;
        for(const it of items.slice(0,48)) {
          if(!it || typeof it !== "object")continue;
          const verdict=typeof it.pass==="boolean"?(it.pass?"Passed":"Rejected"):"Wave "+it.wave+" · "+it.effort;
          body.append(node("strong",section+" "+it.id+" · "+verdict),node("p",String(it.focus||it.evidence||"")));
        }
      }
    } else if(Array.isArray(parsed?.edits)) {
      for(const e of parsed.edits.slice(0,64)) {
        if(typeof e?.path!=="string")continue;
        const details=node("details",null,"turn-raw");
        details.append(node("summary",(e.before?"Edit ":"Create ")+e.path));
        if(e.before)details.append(node("pre",String(e.before),"turn-old"));
        details.append(node("pre",String(e.after||""),"turn-new"));body.append(details);
      }
    }
    for(const key of ["resolution","counterevidence"])if(typeof parsed?.[key]==="string")body.append(node("p",parsed[key]));
    if(!body.childElementCount)body.append(node("pre",text));
    else body.append(disclosure("Original reply",text));
    return body;
  }
  async function loadTurn(member,call,host) {
    const seq=++turnTicket;
    host.replaceChildren();
    if(!call)return;
    const run=data.id;
    if(call.state==="unavailable"){
      host.append(info("This earlier run recorded the call but did not save its messages."));return;
    }
    host.append(info("Reading local messages…"));
    try {
      const payload=await invoke("agent_turn",{run,call:call.call});
      if(seq!==turnTicket||!host.isConnected)return;
      const meta=node("div",null,"turn-meta");
      meta.append(node("strong",name(call.model)),node("small",[call.senior?"Senior advisor":member.title,call.effort && titleCase(call.effort),byId(call.provider)?.name||call.provider].filter(Boolean).join(" · ")));
      window.brandModel?.(meta.querySelector("strong"),call.model);
      const assignment=node("article",null,"turn-question");
      const content=payload.request.split("\nAssignment:\n").at(-1);
      const short=content.split(/ Return \{|\n(?:Integrated patch|Current diff|Review findings|Checks actually run|Previous rejection):/)[0].replace(/\.\.$/,".");
      assignment.append(node("strong","Assignment"),node("p",short.length>650?short.slice(0,650)+"…":short),disclosure("Full request and context",payload.request));
      host.replaceChildren(assignment,meta);
      if(payload.activity)host.append(disclosure("Skills and MCP activity",payload.activity));
      if(payload.reply!=null)host.append(response(payload.reply));
      else host.append(info(call.state==="working"?"Working… The reply will appear here.":call.state==="waiting"?"Awaiting a manual response in the run.":"Stopped before a reply was saved."));
      const time=new Date(call.at*1000).toLocaleString();
      host.append(info(time+(call.input+call.output?" · "+(call.input+call.output).toLocaleString()+" tokens":"")));
    }catch(e){if(seq===turnTicket)host.replaceChildren(info(String(e)));}
  }
  let selection=null;
  function showMember(member) {
    const back=button("All agents",()=>{actor=null;selection=null;stamp="";render();root.querySelector('[data-agent="'+member.key+'"]')?.focus();},"team-link");
    back.id="team-back";back.prepend(icon("chevron"));
    const desc=info(member.note);
    const title=node("h2",member.title);const host=node("div");host.id="turn-view";
    root.replaceChildren(back,title,desc);
    if(member.item?.focus)root.append(disclosure("Planner’s instructions",member.item.focus));
    const calls=member.calls;
    if(!calls.length){
      root.append(info(data?"No calls for this role yet.":"No coding run yet."));return;
    }
    const select=node("select");select.id="team-call";select.setAttribute("aria-label","Agent conversation");
    for(const [i,t] of calls.entries()) {
      const part=t.item?"Worker "+t.item:t.role==="Senior repair"?"Repair":t.role==="Senior routing"?"Routing":member.title;
      select.add(new Option(part+" · "+(i+1)+" of "+calls.length+" · v"+t.revision+" · "+label(t,false),t.call));
    }
    if(!calls.some(t=>t.call===selection))selection=null;
    select.value=String(selection??calls.at(-1).call);
    select.onchange=()=>{selection=Number(select.value);loadTurn(member,calls.find(t=>t.call===selection),host);};
    root.append(select,host);loadTurn(member,calls.find(t=>t.call===Number(select.value)),host);
  }
  function render() {
    const members=roster(data);
    const member=members.find(m=>m.key===actor);
    const key=JSON.stringify(member?[data?.id,data?.revision,member]:data||selectedSpace()?.settings||{});
    if (key===stamp)return;
    stamp=key;++turnTicket;
    if(member)showMember(member);
    else {selection=null;actor=null;listMembers(members);}
  }
  async function reload(){
    if(panel.hidden||root.hidden||scope!==context())return;
    const seq=++ticket;
    if(!root.childElementCount)root.append(info("Loading team…"));
    try {
      const next=await invoke("run_team",{chat:view==="chat"?selected:null,run:view==="detail"?selected:chosen});
      if(seq!==ticket||scope!==context())return;
      if (actor && next?.id!==data?.id){actor=null;selection=null;stamp="";}
      data=next;render();
    }catch(e){if(seq===ticket){stamp="";root.replaceChildren(info(String(e)));}}
  }
  window.teamRefresh=reload;
  toggle.onclick=()=>panel.hidden?open():close(true);
  $("work-close").onclick=()=>close(true);
  teamTab.onclick=()=>tab(true);branches.onclick=()=>tab(false);
  $("work-refresh").onclick=()=>root.hidden?loadWork():reload();
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape"||panel.hidden||document.querySelector("dialog[open]"))return;
    if(actor)$("team-back")?.click();else close(true);
  });
})();
