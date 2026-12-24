"use strict";
(() => {
  const list=$("history"), mode=$("sort-mode"), filter=$("status-filter"), clear=$("clear-filter");
  const storeKey="sidebar.order.v1", manual=new Map(), displayed=new Map();
  const compare=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"}).compare;
  let drag=null;
  try {
    const saved=JSON.parse(localStorage.getItem(storeKey));
    if (saved && ["alpha","manual","default"].includes(saved.mode)) {
      mode.value=saved.mode;
      for (const [key,ids] of Object.entries(saved.order||{})) {
        if (Array.isArray(ids) && ids.every(Number.isSafeInteger)) manual.set(key,ids);
      }
    }
  } catch { /* Use the original snapshot order. */ }

  function sync() {
    const filtered=filter.value!=="all";
    $("sidebar-order").toggleAttribute("data-active",filtered || mode.value!=="default");
    clear.hidden=!filtered;
    clear.querySelector("span").textContent=filter.selectedOptions[0].textContent;
    clear.setAttribute("aria-label","Clear chat filter");
  }
  function save() {
    sync();
    try {localStorage.setItem(storeKey,JSON.stringify({mode:mode.value,order:Object.fromEntries(manual)}));}
    catch {error("The sidebar order will only apply for this session.");}
  }
  function sort(scope,items) {
    let result=items;
    if(mode.value==="alpha"){
      result=[...items].sort((a,b)=>compare(a.name??a.title,b.name??b.title));
    } else if(mode.value==="manual" && manual.has(scope)){
      const rank=new Map(manual.get(scope).map((id,i)=>[id,i]));
      result=[...items].sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
    }
    displayed.set(scope,result.map(item=>item.id));
    return result;
  }
  window.sidebarOrder={
    sort,
    get dragging(){return !!drag?.ghost;},
    get filtered(){return filter.value!=="all";},
    match:(_,state)=>filter.value==="all" || state===filter.value,
    clearFilter(){filter.value="all";sync();}
  };
  mode.onchange=()=>{save();historyList();};
  filter.onchange=()=>{sync();historyList();};
  clear.onclick=()=>{window.sidebarOrder.clearFilter();historyList();$("sidebar-order").focus();};
  sync();

  const entry=row=>row.querySelector(":scope > .entry");
  const id=row=>Number(entry(row).dataset.space??entry(row).dataset.chat);
  const peers=row=>Array.from(row.parentElement.children).filter(r=>r.dataset.scope===row.dataset.scope);
  const rowAt=target=>target.closest(".tree-row[data-scope] > .entry")?.parentElement;
  function move(row,target,after){
    if(!target || row===target || row.dataset.scope!==target.dataset.scope)return false;
    const scope=row.dataset.scope, ids=[...displayed.get(scope)], moving=id(row), anchor=id(target);
    if(!ids.includes(moving) || !ids.includes(anchor))return false;
    const original=ids.indexOf(moving);
    ids.splice(original,1);
    const next=ids.indexOf(anchor)+Number(after);
    if(next===original)return false;
    const tops=new Map(peers(row).map(r=>[id(r),r.getBoundingClientRect().top]));
    ids.splice(next,0,moving);
    manual.set(scope,ids);
    mode.value="manual";
    save();
    historyList();
    const peersAfter=list.querySelectorAll('.tree-row[data-scope="'+scope+'"]');
    for (const item of peersAfter){
      const key=id(item), delta=tops.get(key)-item.getBoundingClientRect().top;
      if(key===moving)entry(item).focus({preventScroll:true});
      if(delta && document.documentElement.dataset.motion==="on")
        item.animate([{translate:"0 "+delta+"px"},{translate:"0 0"}],{duration:170,easing:"ease-out"});
    }
    return true;
  }
  list.addEventListener("keydown",e=>{
    const row=rowAt(e.target);
    if(!row || !e.altKey || !["ArrowDown","ArrowUp"].includes(e.key))return;
    e.preventDefault();
    const down=e.key==="ArrowDown", rows=peers(row);
    if(move(row,rows[rows.indexOf(row)+(down?1:-1)],down))
      document.activeElement.scrollIntoView({block:"nearest"});
  });

  list.addEventListener("pointerdown",e=>{
    const row=rowAt(e.target);
    if(!row || drag || e.button!==0 || !e.isPrimary || e.pointerType==="touch")return;
    const rows=peers(row);
    if(rows.length<2)return;
    drag={row,rows,pointer:e.pointerId,x:e.clientX,y:e.clientY};
  });
  function position(){
    const d=drag;
    if(!d?.ghost)return;
    const box=list.getBoundingClientRect();
    const x=d.left, y=d.py-d.offset;
    d.ghost.style.transform="translate("+x+"px,"+y+"px)";
    d.marker?.classList.remove("drop-before","drop-after");
    d.target=null;
    if(d.px<box.left || d.px>box.right || d.py<box.top || d.py>box.bottom)return;
    const hovered=d.rows.find(r=>{
      const rect=r.getBoundingClientRect();
      const nest=r.nextElementSibling;
      const end=nest?.classList.contains("nest")?nest.getBoundingClientRect().bottom:rect.bottom;
      return d.py>=rect.top-1 && d.py<=end+1;
    });
    if(hovered && hovered!==d.row){
      const rect=hovered.getBoundingClientRect();
      d.target=hovered;
      const offset=d.py-(rect.top+rect.height/2);
      d.after=Math.abs(offset)<3 ? d.rows.indexOf(hovered)>d.rows.indexOf(d.row) : offset>0;
      const nest=hovered.nextElementSibling;
      d.marker=d.after && nest?.classList.contains("nest") && nest.childElementCount ? nest.lastElementChild : hovered;
      d.marker.classList.add(d.after?"drop-after":"drop-before");
    }
    const speed=d.py<box.top+24?-7:d.py>box.bottom-24?7:0;
    const prev=list.scrollTop;
    if(speed)list.scrollTop+=speed;
    if(list.scrollTop!==prev)d.frame=requestAnimationFrame(position);
  }
  document.addEventListener("pointermove",e=>{
    const d=drag;
    if(!d || d.pointer!==e.pointerId)return;
    if(!d.ghost){
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<5)return;
      if(!d.row.isConnected){drag=null;return;}
      list.setPointerCapture(d.pointer);
      const rect=d.row.getBoundingClientRect();
      d.left=rect.left;d.offset=d.y-rect.top;
      d.ghost=node("div",entry(d.row).querySelector("span:not(.status-dot)")?.textContent||entry(d.row).textContent);
      d.ghost.id="order-ghost";d.ghost.setAttribute("aria-hidden","true");
      d.ghost.style.width=rect.width+"px";
      document.body.append(d.ghost);
      list.classList.add("sorting");
      d.row.classList.add("dragging");
    }
    d.px=e.clientX;d.py=e.clientY;
    cancelAnimationFrame(d.frame);
    d.frame=requestAnimationFrame(position);
  });
  function finish(commit){
    const d=drag;
    drag=null;
    if(!d?.ghost)return;
    cancelAnimationFrame(d.frame);
    if(list.hasPointerCapture(d.pointer))list.releasePointerCapture(d.pointer);
    d.ghost.remove();
    list.classList.remove("sorting");
    if(!commit || !move(d.row,d.target,d.after))historyList();
  }
  document.addEventListener("pointerup",e=>{
    if(e.pointerId!==drag?.pointer)return;
    if(drag.ghost){
      cancelAnimationFrame(drag.frame);
      drag.px=e.clientX;drag.py=e.clientY;
      position();
    }
    finish(true);
  });
  document.addEventListener("pointercancel",()=>finish(false));
  list.addEventListener("lostpointercapture",e=>{if(e.target===list)finish(false);});
  window.addEventListener("blur",()=>finish(false));
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && drag?.ghost){e.stopPropagation();e.preventDefault();finish(false);}
  },true);
})();
