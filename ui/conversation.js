"use strict";
const chatEfforts = new Map();
let liveEfforts = new Map();
const effortName = id => ({xhigh:"Extra high",max:"Max",none:"None"})[id] || titleCase(id);

function updateRoutes(models, efforts) {
  liveEfforts = new Map(models.map(id=>[id, efforts?.[id]]).filter(([,e])=>e?.options?.length));
  const picker=$("chat-model");
  picker.replaceChildren(...Array.from(liveEfforts.keys(),id=>new Option(pretty(id),id)));
  if (view==="chat") titleBar();
  document.dispatchEvent(new Event("model-list-updated"));
}
function loadEfforts(el, model, chosen) {
  const info=liveEfforts.get(model);
  const levels=info?.options||[];
  const preferred=chosen??(levels.includes("medium")?"medium":info?.default);
  const value=levels.includes(preferred)?preferred:"";
  const key=JSON.stringify([levels,value]);
  if (el.dataset.route===key && el.value===value) return;
  el.dataset.route=key;
  el.replaceChildren(...levels.map(id=>new Option(effortName(id),id)));
  if (!value) el.prepend(new Option(levels.length?"Effort…":"Unavailable",""));
  el.disabled=!levels.length;
  el.value=value;
}
function setRoute(model, effort) {
  const picker=$("chat-model");
  if (!liveEfforts.size) {
    picker.replaceChildren(new Option(pretty(model),model));
    $("chat-effort").replaceChildren(new Option("Effort",""));
    delete $("chat-effort").dataset.route;
    chatControls();
    return;
  }
  const missing=picker.querySelector("option[data-missing]");
  if (missing && missing.value!==model) missing.remove();
  if (!liveEfforts.has(model) && !picker.querySelector("option[data-missing]")) {
    const entry=new Option(pretty(model),model);
    entry.dataset.missing="";
    entry.disabled=true;
    picker.prepend(entry);
  }
  picker.value=model;
  loadEfforts($("chat-effort"),model,effort);
  chatControls();
}

// Build native text nodes only, even for generated code containing HTML.
function richText(text,photos) {
  const body=node("div",null,"answer");
  let fence;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      if (fence) {fence=null;continue;}
      const pre=node("pre");
      fence=node("code");
      pre.append(fence);
      body.append(pre);
      continue;
    }
    if (fence) {fence.append(line+"\n");continue;}
    const match=line.trim().match(/^!\[([^\]]{0,160})\]\(([^)\n]{1,512})\)$/);
    if(match && body.querySelectorAll(".photo").length<8){
      const ref=match[2].match(/^attachment:([1-4])$/);
      const key=ref && photos[Number(ref[1])-1];
      const src=key ? "photo:"+key : match[2];
      if(key || /^(docs|images|icons|assets|screenshots)\/[^/]+\.(png|jpe?g|webp)$/i.test(src)){
        body.append(photoView(src,match[1]||"Image preview"));
        continue;
      }
    }
    const heading=/^#{1,4}\s+/.test(line);
    const part=node(heading?"h3":"div");
    const clean=line.replace(/^#{1,4}\s+/,"").replace(/^[-*] /,"•  ");
    for(const span of clean.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
      if(span.startsWith("**")&&span.endsWith("**")&&span.length>4) part.append(node("b",span.slice(2,-2)));
      else if(span.startsWith("`")&&span.endsWith("`")&&span.length>2) part.append(node("code",span.slice(1,-1)));
      else if (span) part.append(span);
    }
    if(!part.textContent) part.className="spacer";
    body.append(part);
  }
  return body;
}
function messageView(m,photos) {
  const el=node("article",null,"message "+m.role);
  if(m.role==="assistant"){
    const model=pretty(m.model||"ChatGPT");
    const copy=tool("copy","Copy response",async()=>{
      try {
        await navigator.clipboard.writeText(m.text);
        copy.replaceChildren("Copied");
        setTimeout(()=>copy.replaceChildren(icon("copy")),1300);
      } catch {error("Could not copy this response.");}
    });
    const meta=node("div",null,"answer-tools");
    meta.append(copy,node("span",model));
    el.setAttribute("aria-label",model);
    el.append(richText(m.text,photos),meta);
  } else {
    if (m.photos?.length) {
      const group=node("div",null,"photo-group");
      m.photos.forEach((id,i)=>group.append(photoView("photo:"+id,"Photo "+(i+1))));
      el.append(group);
    }
    if(m.role!=="user") el.append(node("strong",m.role==="error"?"Delivery failed":m.model));
    el.append(node("div",m.text));
  }
  return el;
}
