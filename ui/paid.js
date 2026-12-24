"use strict";
(() => {
  const byId=id=>document.getElementById(id);
  const list=byId("model-list"), limit=byId("paid-limit"), presets=byId("limit-presets");
  // Display one current direct ID per family. The public catalog is newest first.
  // This is a browsing preference only. Never choose a paid model for the user.
  const families=[
    /^anthropic\/claude-sonnet-/, /^openai\/gpt-[\d.]+-astra$/, /^meta(?:-llama)?\/muse-ember\b/,
    /^anthropic\/claude-opus-/, /^openai\/gpt-[\d.]+-sol$/, /^meta(?:-llama)?\/muse-glimmer\b/,
    /^(?:cognition|devin)\/devin\b/, /^openai\/gpt-[\d.]+-luna$/, /^anthropic\/claude-haiku-/, /^x-ai\/grok-[\d.]+$/,
    /^meta(?:-llama)?\/muse-spark\b/, /^meta(?:-llama)?\/muse-wonder\b/,
    /^google\/gemini-[\d.]+-(?:pro|flash|neon)$/, /^deepseek\/deepseek-v[\d.]+(?:-flash|-pro)?$/,
    /^qwen\/qwen[\d.]+-coder/, /^z-ai\/glm-[\d.]+$/, /^moonshotai\/kimi-k[\d.]+(?:-pro)?$/
  ];
  function arrange(ids) {
    const featured=new Set();
    for(const pattern of families){
      const found=ids.find(id=>pattern.test(id));
      if(found)featured.add(found);
    }
    const rest=ids.filter(id=>!featured.has(id)).sort();
    return [...featured,...rest].map(id=>{
      const option=new Option(id,id);
      if(featured.has(id))option.dataset.featured="";
      return option;
    });
  }
  function status(text) {
    for(const id of ["models-status","space-models-status"])byId(id).textContent=text;
  }
  let loading=false,stale=false,models=new Map();
  const entry=id=>models.get(String(id||"").trim());
  function limits(id){
    const model=entry(id);
    const cap=n=>Number.isSafeInteger(n)&&n>0?n:null;
    return {context:cap(model?.context),maxOutput:cap(model?.maxOutput)};
  }
  const days=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
  // OpenRouter applies scheduled rates first, then the single highest
  // matching prompt threshold. The threshold is strictly exclusive.
  function rate(id,promptTokens=0){
    const model=entry(id);
    if(!model?.rate||!Number.isSafeInteger(promptTokens)||promptTokens<0)return null;
    const result={...model.rate};
    let tier=null;
    if(model.overrides?.length){
      const now=new Date(),utc=now.getUTCHours()*100+now.getUTCMinutes();
      const validTime=t=>Number.isInteger(t)&&t>=0&&t<2400&&t%100<60;
      for(const item of model.overrides){
        if(item.days!=null){
          if(!Array.isArray(item.days)||!item.days.every(day=>days.includes(day)))return null;
          if(!item.days.includes(days[now.getUTCDay()]))continue;
        }
        const {start,end,min}=item;
        if(start!=null||end!=null){
          if(!validTime(start)||!validTime(end))return null;
          if(!(start<end?utc>=start&&utc<end:utc>=start||utc<end))continue;
        }
        if(min==null){
          if(!item.rate)return null;
          Object.assign(result,item.rate);
        }else{
          if(!Number.isSafeInteger(min)||min<0)return null;
          if(promptTokens>min&&(!tier||min>tier.min))tier=item;
        }
      }
      if(tier&&!tier.rate)return null;
      if(tier)Object.assign(result,tier.rate);
    }
    const valid=n=>Number.isFinite(n)&&n>=0;
    if(![result.input,result.output,result.request].every(valid)||
      ![result.cacheRead,result.reasoning].every(n=>n==null||valid(n)))return null;
    return result;
  }
  const tiered=id=>!!entry(id)?.overrides?.length;
  const money=new Intl.NumberFormat("en-US",{maximumSignificantDigits:6});
  function priceLabel(id){
    const fees=rate(id);
    if(!fees)return {label:"Rates unavailable",hint:"No fixed token rates available. Check OpenRouter before confirming."};
    const usd=n=>"$"+money.format(n);
    const input=usd(fees.input*1e6),output=usd(fees.output*1e6);
    const extra=fees.request?" + "+usd(fees.request)+"/request":"";
    const label=input+" in · "+output+" out"+extra;
    const hint=[input+" input and "+output+" output per million tokens (USD)"+extra+".",
      tiered(id)?"Rates may vary with prompt length or time of day.":"",
      stale?"Last loaded prices. Refresh failed.":""].filter(Boolean).join(" ");
    return {label,hint};
  }
  async function load(refresh=false) {
    for(const el of document.querySelectorAll('input[data-models="model-list"]'))window.brandModel?.(el,el.value);
    if(loading || (!refresh&&list.options.length))return;
    loading=true;
    status("Loading the public OpenRouter catalog…");
    try {
      const rows=await invoke("router_models");
      const next=new Map();
      for(const row of rows){
        const model=typeof row==="string"?{id:row}:row;
        if(typeof model?.id==="string"&&model.id.includes("/"))next.set(model.id,model);
      }
      if(!next.size)throw Error();
      const ids=[...next.keys()];
      list.replaceChildren(...arrange(ids));
      models=next;
      stale=false;
      status("Coding picks first. Search all "+ids.length.toLocaleString()+" models by name or ID.");
    } catch {
      stale=!!models.size;
      status(list.options.length?"Refresh failed. Showing the last loaded list.":"Catalog unavailable. Refresh or enter a vendor/model ID.");
    } finally {
      loading=false;
      document.dispatchEvent(new Event("paid-catalog-ready"));
    }
  }
  for(const id of ["router-models","space-models"])byId(id).onclick=()=>load(true);

  function syncLimit(){
    for(const button of presets.children){
      button.disabled=limit.disabled;
      button.setAttribute("aria-pressed",String(limit.valueAsNumber===Number(button.value)));
    }
  }
  for(const amount of [0.5,1,2,5,10,25]){
    const button=document.createElement("button");
    button.type="button";
    button.value=String(amount);
    button.textContent="$"+(amount<1?amount.toFixed(2):amount);
    button.title="Fill in a "+button.textContent+" limit. You still review and confirm the run.";
    button.onclick=()=>{
      if(limit.disabled)return;
      limit.value=amount.toFixed(2);
      limit.dispatchEvent(new Event("input",{bubbles:true}));
    };
    presets.append(button);
  }
  limit.addEventListener("input",syncLimit);
  syncLimit();
  window.paidCatalog={load,syncLimit,rate,limits,tiered,priceLabel,stale:()=>stale};
})();
