"use strict";
(() => {
  const choice=document.getElementById("motion-choice");
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  try {
    const saved=localStorage.getItem("menuMotion");
    if (["subtle","system","off"].includes(saved)) choice.value=saved;
  } catch {}
  function motion() {
    const on=choice.value==="subtle" || (choice.value==="system"&&!reduced.matches);
    document.documentElement.dataset.motion=on?"on":"off";
  }
  choice.onchange=()=>{
    motion();
    try {localStorage.setItem("menuMotion",choice.value);}
    catch {error("This animation setting will only apply for this session.");}
  };
  reduced.addEventListener("change",motion);
  motion();

  // Model IDs are editable. Keep a single listbox in the active dialog so
  // suggestions stay reachable without changing text until a row is chosen.
  const menu=document.createElement("div");
  menu.id="model-suggestions";
  menu.className="model-suggestions";
  menu.popover="manual";
  menu.setAttribute("role","listbox");
  menu.setAttribute("aria-label","Model IDs");
  let field, active;
  const vendors={openai:"OpenAI",anthropic:"Anthropic",meta:"Meta",google:"Google",deepseek:"DeepSeek",moonshotai:"Moonshot",qwen:"Qwen","x-ai":"xAI",opencode:"OpenCode"};
  function modelName(name){
    const title=name.split("-").map(part=>part.charAt(0).toUpperCase()+part.slice(1)).join(" ");
    return title.replace(/^Gpt /,"GPT-").replace(/^Glm /,"GLM-").replace(/^Deepseek /,"DeepSeek ");
  }
  function close() {
    if(!field)return;
    field.setAttribute("aria-expanded","false");
    field.removeAttribute("aria-activedescendant");
    field.removeAttribute("aria-controls");
    menu.hidePopover();
    menu.remove();
    menu.replaceChildren();
    field=active=null;
  }
  function mark(row) {
    if(active)active.setAttribute("aria-selected","false");
    active=row;
    if(!row){field.removeAttribute("aria-activedescendant");return;}
    row.setAttribute("aria-selected","true");
    field.setAttribute("aria-activedescendant",row.id);
    row.scrollIntoView({block:"nearest"});
  }
  function show(el,filter,all=false) {
    if(field && field!==el) close();
    const source=document.getElementById(el.dataset.models);
    if(!source || el.disabled || el.readOnly)return close();
    const paid=source.id==="model-list";
    const words=filter?el.value.trim().toLowerCase().split(/[\s/]+/).filter(Boolean):[];
    const options=Array.from(source.options).filter(o=>!o.disabled);
    if(source.id==="codex-models" && ["agent","space-agent"].includes(el.id))
      options.unshift(new Option("Auto · Orchestrator chooses","auto"));
    if(source.id==="codex-models" && /^(space-)?(model|advisor|agent)$/.test(el.id)){
      for(const [id,label] of Object.entries(window.cliRoles||{}))options.push(new Option(label+" · Linked CLI","acp:"+id+":default"));
    }
    const picks=paid&&!all&&!words.length&&options.some(o=>o.hasAttribute("data-featured"));
    const visible=options.filter(o=>{
      if(picks)return o.hasAttribute("data-featured")||o.value===el.value;
      const search=o.value.toLowerCase()+" "+o.text.toLowerCase()+(paid&&o.value.startsWith("openai/")?" chatgpt":"");
      return words.every(w=>search.includes(w));
    });
    if(!visible.length)return close();
    if(paid)menu.dataset.heading=(picks?"Coding picks":words.length?"Search results":"All compatible models")+" · USD per 1M tokens";
    else delete menu.dataset.heading;
    const r=el.getBoundingClientRect();
    const above=innerHeight-r.bottom<255 && r.top>innerHeight-r.bottom;
    const width=Math.min(innerWidth-24,Math.max(paid?382:264,r.width));
    menu.style.width=width+"px";
    menu.style.left=Math.max(12,Math.min(r.left,innerWidth-width-12))+"px";
    menu.style.top=above?"auto":r.bottom+6+"px";
    menu.style.bottom=above?innerHeight-r.top+6+"px":"auto";
    menu.style.maxHeight=Math.min(360,(above?r.top:innerHeight-r.bottom)-18)+"px";
    menu.replaceChildren(...visible.map((o,i)=>{
      const row=document.createElement("div");
      row.setAttribute("role","option");
      row.id="suggestion-"+i;
      row.dataset.value=o.value;
      window.brandModel?.(row,o.value.startsWith("acp:")?o.value.split(":")[1]:o.value);
      if(paid){
        const [vendor,name]=o.value.split("/");
        row.dataset.vendor=Object.hasOwn(vendors,vendor)?vendors[vendor]:vendor;
        const {label,hint}=paidCatalog.priceLabel(o.value);
        row.setAttribute("aria-label",o.value+". "+hint);
        row.title=o.value+"\n"+hint;
        const title=document.createElement("span"),price=document.createElement("small");
        title.textContent=o.hasAttribute("data-featured")?modelName(name):name;
        price.textContent=label;
        row.append(title,price);
      }else row.textContent=o.text;
      return row;
    }));
    if(picks&&visible.length<options.length){
      const more=document.createElement("div");
      more.id="suggestion-more";
      more.dataset.more="";
      more.setAttribute("role","option");
      more.textContent="Show all "+options.length.toLocaleString()+" models";
      menu.append(more);
    }
    if(!field){
      field=el;
      (el.closest("dialog")||document.body).append(menu);
      el.setAttribute("aria-controls",menu.id);
      el.setAttribute("aria-expanded","true");
      menu.showPopover();
    }
    menu.scrollTop=0;
    mark(menu.children[visible.findIndex(o=>o.value===el.value)]);
  }
  function pick(row) {
    const el=field;
    if(row.hasAttribute("data-more")){
      show(el,false,true);
      mark(menu.firstChild);
      return;
    }
    el.value=row.dataset.value;
    close();
    el.dispatchEvent(new Event("input",{bubbles:true}));
    el.dispatchEvent(new Event("change",{bubbles:true}));
  }
  menu.onpointerdown=e=>e.preventDefault();
  document.addEventListener("paid-catalog-ready",()=>{
    const input=document.activeElement;
    if(input?.matches('input[data-models="model-list"]')&&input.getClientRects().length){
      show(input,!!input.value && !Array.from(document.getElementById("model-list").options).some(o=>o.value===input.value));
    }
  });
  menu.onclick=e=>{
    const row=e.target.closest('[role="option"]');
    if(field&&row?.parentNode===menu)pick(row);
  };
  document.addEventListener("click",e=>{
    if(e.target.matches("input[data-models]"))show(e.target,false);
  });
  document.addEventListener("input",e=>{
    if(e.target.matches("input[data-models]"))window.brandModel?.(e.target,e.target.value);
    if(e.isTrusted && e.target.matches("input[data-models]"))show(e.target,true);
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && document.querySelector("select:open")){
      // Escape should dismiss the picker without also dismissing Team or search.
      e.stopPropagation();
      return;
    }
    if(e.isComposing||!e.target.matches("input[data-models]"))return;
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      if(!field)show(e.target,false);
      if(!field)return;
      const down=e.key==="ArrowDown";
      mark(down?(active?.nextElementSibling||menu.firstChild):(active?.previousElementSibling||menu.lastChild));
    }else if(field&&e.key==="Enter"&&active)pick(active);
    else if(field&&e.key==="Escape")close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  },true);
  document.addEventListener("focusout",e=>{if(e.target===field)close();});
  document.addEventListener("scroll",e=>{if(e.target!==menu)close();},true);
  document.addEventListener("close",close,true);
  window.addEventListener("blur",close);
  window.addEventListener("resize",close);
  window.modelChoices=(el,id)=>{
    if(el===field)close();
    window.brandModel?.(el,id?el.value:"");
    if(!id){
      delete el.dataset.models;
      for(const key of ["role","aria-autocomplete","aria-expanded"])el.removeAttribute(key);
      return;
    }
    el.dataset.models=id;
    el.autocomplete="off";
    el.setAttribute("role","combobox");
    el.setAttribute("aria-autocomplete","list");
    el.setAttribute("aria-expanded","false");
  };
  for(const el of document.querySelectorAll("input[data-models]"))modelChoices(el,el.dataset.models);
})();
