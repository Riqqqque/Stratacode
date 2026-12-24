"use strict";
(() => {
  const page=$("assistants"), content=$("assistant-content"), notice=$("assistant-notice");
  const buttons=all("[data-assistant]"), external=$("assistant-external"), close=$("assistant-close");
  let selectedSite="", displayed="", requested=false, syncing=false, lastBounds="";
  // Resize, dialog opening and navigation may race native view creation.
  // Reconcile against the latest layout after each IPC operation.
  async function sync(){
    requested=true;
    if(syncing)return;
    syncing=true;
    try{
      do{
        requested=false;
        const target=page.hidden || document.querySelector("dialog[open]") ? "" : selectedSite;
        if(displayed && target!==displayed){
          await invoke("assistant_panel",{id:displayed,frame:null});
          displayed=lastBounds="";
          requested=true;
          continue;
        }
        if(!target)continue;
        const rect=content.getBoundingClientRect();
        const px=n=>Math.round(n*devicePixelRatio);
        const frame={x:px(rect.left),y:px(rect.top),width:px(rect.width),height:px(rect.height)};
        if(lastBounds===JSON.stringify(frame))continue;
        await invoke("assistant_panel",{id:target,frame});
        displayed=target;
        lastBounds=JSON.stringify(frame);
        notice.textContent="";
      }while(requested);
    }catch(e){notice.textContent=String(e);}
    finally{syncing=false;if(requested)void sync();}
  }
  function select(id){
    selectedSite=id;
    for(const b of buttons)b.setAttribute("aria-pressed",String(b.dataset.assistant===id));
    external.hidden=close.hidden=!id;
    $("assistant-empty").hidden=!!id;
    notice.textContent=id?"Opening the official site…":"";
    void sync();
  }
  async function open(id){
    try{await invoke("assistant_launch",{id});}
    catch(e){notice.textContent=String(e);}
  }
  for(const b of buttons){
    const id=b.dataset.assistant;
    if(id!=="duet")window.brandModel?.(b,id==="dot"?"openai":"grok");
    b.onclick=()=>{
      if(id==="grok"){select("");void open(id);}
      else select(id);
    };
  }
  external.onclick=()=>open(selectedSite);
  close.onclick=()=>select("");
  new ResizeObserver(sync).observe(content);
  new MutationObserver(()=>{if(page.hidden)select("");else void sync();})
    .observe(page,{attributeFilter:["hidden"]});
  new MutationObserver(sync).observe(document.body,{subtree:true,attributeFilter:["open"]});
  window.addEventListener("resize",sync);
})();
