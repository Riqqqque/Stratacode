"use strict";
(() => {
  function dialog(id, title) {
    const root=node("dialog");
    root.id=id;
    root.setAttribute("aria-label",title);
    const header=node("div",null,"between"), close=node("button",null,"icon");
    close.setAttribute("aria-label","Close");
    close.append(icon("x"));
    close.onclick=()=>root.close();
    header.append(node("h2",title),close);
    root.append(header);
    document.body.append(root);
    return root;
  }
  function button(text,fn,style="secondary") {
    const b=node("button",text,style);
    b.onclick=fn;
    return b;
  }
  const sheet=dialog("contact-sheet","Chat connections");
  const list=node("div"), pending=node("div"), other=node("select");
  other.setAttribute("aria-label","Choose a conversation");
  const status=node("p",null,"hint");
  const name=id=>{
    const chat=threadFor(id);
    if (!chat) return "Missing chat";
    return [projectFor(chat.space)?.name || "Chats",chat.title,"#"+id].join(" / ");
  };
  let id,detail;
  const composer=node("form"), destination=node("select"), body=node("textarea");
  const send=node("button","Send","primary"), result=node("span"), actions=node("div",null,"connect-row");
  composer.id="note-form";
  destination.id="note-target";
  destination.required=true;
  destination.setAttribute("aria-label","Destination chat");
  body.id="note-body";
  body.maxLength=4000;
  body.required=true;
  body.placeholder="Write a message to the other chat…";
  body.setAttribute("aria-label","Direct message");
  send.id="note-send";
  send.type="submit";
  send.append(icon("arrow"));
  result.id="note-result";
  result.setAttribute("role","status");
  actions.append(result,send);
  const instruction=node("p",null,"hint");
  instruction.append("Send directly without linking, or type ",node("code","Tell #42: your message")," in chat. A busy chat reads it on its next turn.");
  composer.append(node("strong","Message another chat"),destination,body,actions,instruction);
  const sending=new Set(), notes=new Map();
  function updateNote() {
    const unavailable=destination.options.length<2 || sending.has(id);
    destination.disabled=body.disabled=unavailable;
    send.disabled=unavailable || !destination.value || !body.value.trim();
  }
  function prepareNote() {
    const draft=notes.get(id);
    const options=snapshot.chats.filter(c=>c.id!==id).map(c=>{
      const space=projectFor(c.space);
      const scope=space ? (space.path ? "Project " : "Group ")+space.name : "Chats";
      return new Option("#"+c.id+" · "+scope+" / "+c.title,c.id);
    });
    destination.replaceChildren(new Option(options.length?"Choose a destination chat…":"Create another chat to send a message",""),...options);
    if (draft) destination.value=draft.target;
    body.value=draft?.text || "";
    result.textContent=draft?.status || "";
    result.classList.remove("failed");
    updateNote();
  }
  destination.onchange=body.oninput=()=>{
    notes.set(id,{target:destination.value,text:body.value});
    result.textContent="";
    updateNote();
  };
  composer.onsubmit=async event=>{
    event.preventDefault();
    const origin=id, target=Number(destination.value), text=body.value.trim();
    if (!origin || !target || origin===target || !text || sending.has(origin)) return;
    sending.add(origin);
    updateNote();
    result.classList.remove("failed");
    result.textContent="Sending…";
    try {
      await invoke("send_note",{id:origin,target,text});
      const receipt="Delivered to "+name(target);
      notes.set(origin,{target:String(target),text:"",status:receipt});
      if (id===origin) {
        body.value="";
        result.textContent=receipt;
      }
      await refresh();
    } catch(e) {
      if (id===origin) {
        result.classList.add("failed");
        result.textContent=String(e);
      }
    } finally {
      sending.delete(origin);
      if (id===origin) updateNote();
    }
  };
  async function change(cmd,args) {
    if (!id) return;
    try {
      status.textContent="";
      await invoke(cmd,{id,...args});
      detail=await invoke("chat_detail",{id,metadataOnly:true});
      render();
      await refresh();
    } catch(e){status.textContent=String(e);}
  }
  const link=button("Link chats",()=>change("link_chat",{other:Number(other.value),linked:true}));
  const pair=node("div",null,"connect-row");
  pair.append(other,link);
  sheet.append(composer,node("strong","Agent connections"),node("p","Link chats to let agents see each other’s titles and propose notes. Review agent proposals here before delivery or changes to your Master instruction. Linking shares no message history and starts no model calls.","hint"),pair,list,pending,status);
  function render() {
    const links=detail.links || [];
    other.replaceChildren(...snapshot.chats.filter(c=>c.id!==id && !links.includes(c.id)).map(c=>new Option(name(c.id),c.id)));
    if (!other.options.length) other.add(new Option("Create another chat to link",""));
    link.disabled=other.disabled=!other.value;
    list.replaceChildren();
    pending.replaceChildren();
    for (const i of links) {
      const row=node("div",null,"connect-row");
      row.append(node("span",name(i)),button("Unlink",()=>change("link_chat",{other:i,linked:false}),"flat"));
      list.append(row);
    }
    for (const item of detail.proposals || []) {
      const card=node("div",null,"proposal");
      const buttons=node("div",null,"connect-row");
      buttons.append(button("Dismiss",()=>change("decide",{proposal:item.id,approve:false}),"flat"),
        button(item.target?"Deliver note":"Replace Master instruction",async()=>{
          if (!item.target && $("master-status").textContent==="Unsaved changes"){
            status.textContent="Save or clear your unsaved Master instruction first.";return;
          }
          await change("decide",{proposal:item.id,approve:true});
          if (!item.target) masterLoaded=false;
        },"primary"));
      card.append(node("strong",item.target?"To "+name(item.target):"Proposed Master instruction for all chats"),
        node("small",pretty(item.model)),node("p",item.text),buttons);
      pending.append(card);
    }
  }
  window.syncContacts=data=>{
    const n=data.proposals?.length || 0;
    $("contacts").title=n?n+" proposals to review":"Send a message or manage chat connections";
    $("contacts").classList.toggle("pending",n>0);
    $("contacts").setAttribute("aria-label",$("contacts").title);
  };
  $("contacts").onclick=async()=>{
    id=selected;
    try{
      const origin=id, data=await invoke("chat_detail",{id,metadataOnly:true});
      if (view!=="chat" || id!==origin || selected!==origin || sheet.open) return;
      detail=data;
      prepareNote();
      render();
      status.textContent="";
      sheet.showModal();
    }
    catch(e){error(e);}
  };

  const screen=icon("panel");
  screen.firstElementChild.setAttribute("d",
    "M12 16H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v6M10 16v4M7 20h6" +
    "M14 10l8 4-3.5 1.4L17 19zM18.5 15.4l3.5 4.8");
  const panel=dialog("computer","Computer control");
  panel.querySelector("h2").prepend(screen.cloneNode(true));
  const open=button("Computer control",async()=>{
    panel.showModal();
    await loadWindows();
  },"secondary");
  open.id="open-computer";
  open.setAttribute("aria-haspopup","dialog");
  open.setAttribute("aria-controls","computer");
  open.prepend(screen);
  $("header-actions").append(open);
  const targets=node("select"), title=node("label","Window"),preview=node("img");
  targets.id="window-target";
  title.htmlFor=targets.id;
  targets.setAttribute("aria-label","Target window");
  preview.alt="Local preview of the selected window";
  preview.hidden=true;
  const targetRow=node("div",null,"connect-row");
  const reload=button("Refresh",loadWindows);
  reload.prepend(icon("reload"));
  targetRow.append(targets,reload);
  const log=node("p",null,"task-log"),goal=node("textarea"),step=node("div",null,"connect-row");
  log.setAttribute("role","status");
  goal.id="computer-goal";
  const taskLabel=node("label","Task or follow-up");
  taskLabel.htmlFor=goal.id;
  goal.setAttribute("aria-label","Task or follow-up instruction");
  goal.maxLength=1600;
  goal.placeholder="What should I do in this window?";
  const hint=node("p","Use Windows + H in the task box for Windows voice typing. Windows handles dictation online. While working, add a follow-up here or hold Esc to stop.","hint");
  let running=false,ticket=0;
  const start=button("Start task",run,"primary");
  const stop=button("Stop",()=>{log.textContent="Stopping…"; invoke("stop_computer").catch(e=>log.textContent=String(e));});
  step.classList.add("computer-actions");
  step.append(log,stop,start);
  const handoff=node("details");
  const copyGoal=button("Copy task and open ChatGPT",async()=>{
    try{
      if (goal.value.trim()) await navigator.clipboard.writeText(goal.value);
      await invoke("launch_chatgpt");
      log.textContent="Select Skydive by your profile, then paste the task.";
    }catch(e){log.textContent=String(e);}
  });
  handoff.append(node("summary","Use OpenAI Skydive"),node("p","For real-time voice and cross-app work, open Skydive in ChatGPT and paste the task. This replaces your clipboard with just the text above. Nothing is submitted automatically."),copyGoal);
  panel.append(node("p","Experimental · GPT-6.3 Astra via ChatGPT. Start sends this window’s screenshots, visible control labels, your Master instruction and task to Codex. Up to eight calls including optional skill and read-only MCP lookups. Tool queries can reach connected services. Clicks, typing, navigation keys and scrolling run automatically. Choose a trusted window without personal data or secrets."),title,targetRow,preview,taskLabel,goal,hint,step,handoff);
  function state(){
    targets.disabled=reload.disabled=copyGoal.disabled=running;
    stop.hidden=!running;
    start.textContent=running?"Add instruction":"Start task";
    start.disabled=(!running && (!targets.value||preview.hidden)) || !goal.value.trim();
  }
  async function loadWindows(){
    ++ticket;
    preview.hidden=true;
    preview.removeAttribute("src");
    targets.replaceChildren(new Option("Select a visible window…",""));
    state();
    log.textContent="Finding windows…";
    try{
      const wins=await invoke("windows_list");
      for(const w of wins)targets.add(new Option(w.title,w.id));
      log.textContent=wins.length?"Preview stays local until you start.":"No supported windows available.";
    }catch(e){log.textContent=String(e);}
  }
  targets.onchange=async()=>{
    const seq=++ticket;
    preview.hidden=true;
    state();
    if(!targets.value)return;
    log.textContent="Capturing a local preview…";
    try{
      const bytes=await invoke("preview_window",{id:targets.value});
      if(seq!==ticket)return;
      preview.src="data:image/png;base64,"+bytes;
      preview.hidden=false;
      log.textContent="Keep the window visible and still. Starting takes control of the mouse and keyboard.";
    }catch(e){log.textContent=String(e);}
    state();
  };
  goal.oninput=state;
  async function run(){
    const text=goal.value.trim();
    if(!text)return;
    if(running){
      try{await invoke("steer_computer",{text});goal.value="";log.textContent="Instruction added.";}
      catch(e){log.textContent=String(e);}
      state();return;
    }
    running=true;
    goal.value="";
    goal.placeholder="Add a follow-up while the task runs…";
    state();
    try{log.textContent=await invoke("run_computer",{id:targets.value,goal:text});}
    catch(e){log.textContent=String(e);}
    finally{
      running=false;goal.placeholder="What should I do in this window?";
      preview.hidden=true;preview.removeAttribute("src");targets.value="";state();refresh();
    }
  }
  panel.onclose=()=>{
    if(running)stop.click();
    ++ticket;
    preview.removeAttribute("src");
    preview.hidden=true;
    targets.replaceChildren();
  };
  window.__TAURI__.event.listen("computer-progress",e=>{if(running)log.textContent=e.payload;}).catch(()=>{});
  state();
})();
