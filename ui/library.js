"use strict";
(() => {
  const dialog=$("library"), list=$("library-items"), form=$("skill-form");
  const tabs=all("[data-library]"), filter=$("library-filter"), status=$("library-status");
  const access=$("agent-access"), server=$("mcp-form"), confirmation=$("library-confirm");
  const key="strata.skills.v1";
  let mode, items=[], editing, request=0, partial=false, writing=false, accessTicket=0, offline=false;
  const help={
    local:"Save reusable instructions on this device. Insert a skill into a chat or coding draft, then review it before sending. Keep secrets out.",
    skills:"Manage skills across Codex and Strata. Changes apply to your shared Codex configuration.",
    mcp:"Manage shared Codex connections. Checking status can start configured servers. Expand a server’s tools to see what it offers."
  };
  async function setAccess(enabled){
    const ticket=++accessTicket;
    access.disabled=true;
    $("access-state").textContent=enabled===null?"Checking…":"Saving…";
    try{
      const saved=await invoke("agent_access",{enabled});
      if(ticket!==accessTicket)return;
      if(typeof saved!=="boolean")throw Error();
      access.checked=saved;
      access.disabled=false;
      $("access-state").textContent=saved?"On · Skills and MCP":"Off · Skills and MCP";
    }catch{
      if(ticket!==accessTicket)return;
      access.checked=false;
      $("access-state").textContent="Access unknown. Refresh to check.";
    }
  }
  access.onchange=()=>setAccess(access.checked);
  function editor(open){
    server.hidden=!open;
    $("library-tools").hidden=list.hidden=$("library-access").hidden=open;
    if(open){
      server.reset();
      $("mcp-kind").onchange();
      status.textContent="";
      $("mcp-name").focus();
    }
  }
  $("mcp-kind").onchange=()=>{
    const local=$("mcp-kind").value==="add_stdio";
    $("mcp-local").hidden=!local;
    $("mcp-remote").hidden=local;
    $("mcp-url").required=!local;
    $("mcp-command").required=local;
    $("mcp-url").disabled=local;
    $("mcp-command").disabled=$("mcp-args").disabled=!local;
    $("mcp-trust-text").textContent=local
      ?"I trust this executable and its arguments. Codex can run it automatically with my Windows account permissions."
      :"I trust this service to receive data used in tool calls.";
  };
  server.oninput=e=>{if(e.target!==$("mcp-trust"))$("mcp-trust").checked=false;};
  server.onsubmit=e=>{
    e.preventDefault();
    const name=$("mcp-name").value.trim(), kind=$("mcp-kind").value;
    if(items.some(s=>s.name.toLowerCase()===name.toLowerCase())){
      status.textContent="A server with this name already exists.";return;
    }
    let value=$("mcp-url").value.trim();
    if(kind==="add_url"){
      try{
        const url=new URL(value);
        if(!value.startsWith("https://")||url.username||url.password||/[@?#\\]/.test(value))throw Error();
      }catch{status.textContent="Use an HTTPS URL without credentials, a query or a fragment.";return;}
    }else{
      const executable=$("mcp-command").value.trim();
      if(!executable){status.textContent="Enter a trusted executable.";return;}
      const args=$("mcp-args").value.split(/\r?\n/).filter(Boolean);
      if(args.length>63){status.textContent="Use at most 63 arguments.";return;}
      value=JSON.stringify([executable,...args]);
    }
    manage(kind,name,value);
  };
  function ask(button,action,name){
    const remove=action==="remove";
    const verb=remove?"Remove server":"Disable skill";
    $("library-confirm-label").textContent=verb+" “"+name+"” in both Codex and Strata? "+
      (remove?"You’ll need the connection details to add it back.":"You can enable it again later.");
    $("library-confirm-action").textContent=verb;
    $("library-confirm-action").onclick=()=>manage(action,name);
    $("library-confirm-cancel").onclick=()=>{confirmation.hidden=true;button.focus();};
    confirmation.hidden=false;
    $("library-confirm-cancel").focus();
  }
  async function manage(action,name,value=""){
    if(writing){status.textContent="Another change is in progress. Refresh when it finishes.";return;}
    writing=true;
    const ticket=++request;
    confirmation.hidden=true;
    server.inert=list.inert=$("library-tools").inert=true;
    status.textContent=action==="login"?"Complete sign-in in your browser within three minutes.":"Updating Codex…";
    try{
      const result=await invoke("codex_manage",{action,name,value});
      if(!result?.ok)throw Error();
      if(request===ticket)show(mode);
    }catch(e){
      if(request===ticket)status.textContent=typeof e==="string"?e:"Couldn’t update Codex. Refresh and check the configuration.";
    }finally{
      writing=false;
      server.inert=list.inert=$("library-tools").inert=false;
    }
  }
  function actionButton(label,action,name){
    const button=node("button",label,"flat");
    button.dataset.manage=action;
    button.setAttribute("aria-label",label+" "+name);
    button.onclick=()=>["remove","disable_skill"].includes(action)?ask(button,action,name):manage(action,name);
    return button;
  }
  const matchesText=(item,q)=>[item.name,item.description].some(s=>s?.toLowerCase().includes(q));
  function serverRow(row,copy,item,q){
    const states={notStarted:"Not started",starting:"Starting",connected:"Connected",authenticationRequired:"Sign in required",failed:"Connection failed",cancelled:"Cancelled",disabled:"Disabled"};
    const auth={notLoggedIn:"Signed out",bearerToken:"Token",oAuth:"OAuth"};
    const state=!item.enabled?"disabled":item.runtime;
    const badge=node("small",states[state]||(item.tools?.length?"Tools discovered":item.reported?"No tools reported":"Configured only"),"mcp-state");
    badge.dataset.state=state;
    copy.append(badge);
    if(auth[item.auth])copy.append(node("small",auth[item.auth]));
    const tools=item.tools||[];
    if(tools.length){
      const details=node("details");
      const matches=q&&!matchesText(item,q);
      const visible=matches?tools.filter(t=>matchesText(t,q)):tools;
      details.append(node("summary",visible.length+" tool"+(visible.length===1?"":"s")));
      details.ontoggle=()=>{
        if(!details.open||details.childElementCount>1)return;
        const eligible=visible.filter(t=>t.readOnlyAccess).length;
        details.append(node("p",eligible+" of these tools meet the read-only requirements for other providers. Availability is checked again before use."));
        for(const tool of visible){
          details.append(node("code",tool.name));
          if(tool.readOnlyAccess)details.append(node("small","Read-only · Other providers"));
          if(tool.description)details.append(node("p",tool.description));
        }
      };
      details.open=matches;
      copy.append(details);
    }
    const issues={
      auth:"Codex reported an access error. Check sign-in and permissions in Codex.",
      timeout:"The server took too long. Check that it is running, then refresh.",
      missing:"Codex could not find the configured command. Check its installation and path.",
      offline:"Codex could not reach the server. Check the connection and refresh.",
      handshake:"The server did not finish MCP setup. Check its configuration in Codex."
    };
    if(state==="authenticationRequired")copy.append(node("p","Sign in through Codex, then refresh this list."));
    else if(item.toolsError)copy.append(node("p",issues[item.issue]||"Tool discovery failed. Check the server in Codex and refresh."));
    else if(state==="unknown"&&!item.reported)copy.append(node("p","Codex listed this configuration without a live status. Refresh to retry discovery."));
    else if(!tools.length&&state==="connected")copy.append(node("p","No tools reported."));
    if(item.configured&&item.enabled&&(item.auth==="notLoggedIn"||state==="authenticationRequired"||item.auth==="oAuth"))
      row.append(actionButton(item.auth==="oAuth"?"Sign in again":"Sign in","login",item.name));
    if(item.configured||offline)row.append(actionButton("Remove","remove",item.name));
  }
  function insert(skill) {
    const field=$("chat-input");
    const draft=[field.value,skill.description].filter(Boolean).join("\n");
    if(field.disabled||draft.length>field.maxLength){
      status.textContent=field.disabled?"This draft is unavailable.":"This skill would exceed the draft limit. Shorten your draft first.";
      return;
    }
    dialog.close();
    if($("preferences").open)$("preferences").close();
    field.value=draft;field.dispatchEvent(new Event("input",{bubbles:true}));field.focus();
  }
  function edit(index) {
    editing=index;
    status.textContent="";
    $("library-tools").hidden=list.hidden=true;
    form.hidden=false;
    $("skill-delete").hidden=index===null;
    $("skill-delete").textContent="Delete";
    $("skill-name").value=items[index]?.name||"";
    $("skill-body").value=items[index]?.description||"";
    $("skill-name").focus();
  }
  function draw(){
    const q=filter.value.trim().toLowerCase();
    confirmation.hidden=true;
    list.replaceChildren();
    items.forEach((item,i)=>{
      if(!matchesText(item,q)&&!item.tools?.some(t=>matchesText(t,q)))return;
      const row=node("article"), copy=node("div");
      copy.append(node("strong",item.name));
      if(mode==="local"&&item.description)copy.append(node("p",item.description));
      row.append(icon(mode==="mcp"?"plug":"notes"),copy);
      if(mode==="local"){
        const change=node("button","Edit","flat");
        change.onclick=()=>edit(i);row.append(change);
        if(view==="chat"){
          const use=node("button","Insert","secondary");
          use.title="Append to the current draft without sending";use.onclick=()=>insert(item);row.append(use);
        }
      }else if(mode==="mcp")serverRow(row,copy,item,q);
      else{
        const badge=node("small",[item.scope,item.enabled?"Enabled":"Disabled"].filter(Boolean).join(" · "));
        copy.append(badge);
        if(item.description)copy.append(node("p",item.description));
        row.append(actionButton(item.enabled?"Disable":"Enable",item.enabled?"disable_skill":"enable_skill",item.name));
      }
      list.append(row);
    });
    const empty=q?"No matches.":mode==="local"?"No saved skills yet. Create one to reuse it in any chat.":mode==="mcp"?"No MCP servers reported by Codex.":"No skills reported by Codex.";
    const note=offline?"Live status unavailable. Showing configured servers. ":"";
    status.textContent=note+(partial?"Partial list. ":"")+(list.childElementCount?list.childElementCount+" of "+items.length:empty);
  }
  async function inventory(kind,ticket){
    if(kind==="local")return {items:JSON.parse(localStorage.getItem(key)||"[]")};
    if(kind==="skills")return invoke("codex_inventory",{kind});
    try{return await invoke("codex_inventory",{kind:"status"});}
    catch(e){
      if(ticket!==request)throw e;
      offline=true;
      return invoke("codex_inventory",{kind:"mcp"});
    }
  }
  async function show(kind){
    const ticket=++request;
    mode=kind;items=[];partial=offline=false;
    server.inert=list.inert=$("library-tools").inert=false;
    tabs.forEach(b=>b.setAttribute("aria-pressed",String(kind===b.dataset.library)));
    form.hidden=server.hidden=confirmation.hidden=true;
    server.reset();
    filter.value="";list.hidden=$("library-tools").hidden=false;
    filter.placeholder=kind==="mcp"?"Search servers or tools…":"Search skills…";
    $("library-access").hidden=kind==="local";
    if(kind!=="local")setAccess(null);
    $("library-add").hidden=kind!=="local";
    $("mcp-add").hidden=kind!=="mcp";
    $("mcp-add").disabled=true;
    $("library-reload").hidden=kind==="local";
    $("library-help").textContent=help[kind];
    list.replaceChildren();status.textContent=kind==="mcp"?"Checking servers and tools…":"Reading skills…";
    filter.disabled=$("library-reload").disabled=true;
    if(!dialog.open)dialog.showModal();
    try{
      const result=await inventory(kind,ticket);
      if(ticket!==request)return;
      if(!Array.isArray(result.items)||!result.items.every(v=>typeof v?.name==="string"&&
        (kind!=="local"||typeof v.description==="string")))throw Error();
      items=result.items;partial=result.partial;
      filter.disabled=false;draw();filter.focus();$("mcp-add").disabled=false;
    }catch{
      if(ticket!==request)return;
      $("library-add").hidden=true;
      status.textContent=kind==="local"?"Couldn’t read saved skills. Your data was left in place.":"Codex settings unavailable. Check your Codex installation and refresh.";
    }finally{if(ticket===request)$("library-reload").disabled=false;}
  }
  function store(next){
    try{localStorage.setItem(key,JSON.stringify(next));show("local");}
    catch{status.textContent="Couldn’t save changes on this device.";}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const name=$("skill-name").value.trim(),description=$("skill-body").value.trim();
    if(!name||!description){status.textContent="Enter a name and instructions.";return;}
    if(items.some((s,i)=>i!==editing&&s.name.toLowerCase()===name.toLowerCase())){
      status.textContent="A skill with this name already exists.";return;
    }
    const next=items.slice();next[editing??items.length]={name,description};store(next);
  };
  $("skill-delete").onclick=e=>{
    if(e.currentTarget.textContent==="Delete")e.currentTarget.textContent="Confirm delete";
    else store(items.filter((_,i)=>i!==editing));
  };
  $("skill-cancel").onclick=()=>show("local");
  $("library-add").onclick=()=>edit(null);
  $("mcp-add").onclick=()=>{confirmation.hidden=true;editor(true);};
  $("mcp-cancel").onclick=()=>{server.reset();editor(false);draw();$("mcp-add").focus();};
  $("library-reload").onclick=()=>show(mode);
  $("skills-open").onclick=()=>show("local");
  $("mcp-open").onclick=()=>show("mcp");
  tabs.forEach(b=>b.onclick=()=>show(b.dataset.library));
  filter.oninput=draw;
  dialog.onclose=()=>{++request;++accessTicket;items=[];list.replaceChildren();form.reset();server.reset();};
})();
