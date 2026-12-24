"use strict";
(() => {
  // Illustrative per-call assumptions. Effort varies only the reasoning share.
  function preset(work, effort) {
    const [input, visible, calls] = {
      light:[4000,400,4], medium:[12000,1000,10], heavy:[32000,2000,20]
    }[work];
    const reasoning = visible * {low:0.25, medium:0.5, high:1, xhigh:2}[effort];
    return {input, output:visible + reasoning, cache:0, reasoning, calls};
  }

  function project(values, rate, limits = {}) {
    const {agents,hours,calls,input,output,cache,reasoning} = values;
    const valid = n => Number.isFinite(n) && n >= 0;
    if (!Number.isInteger(agents) || agents < 1 || agents > 12)
      return {error:"Choose a whole number of agents from 1 to 12."};
    if (![hours,calls].every(n => valid(n) && n > 0))
      return {error:"Enter positive hours and calls per hour."};
    if (![input,output,cache,reasoning].every(valid) || input === 0 || output === 0)
      return {error:"Enter positive input and output totals. Use zero for unused subsets."};
    if (cache > input || reasoning > output)
      return {error:"Cached input and reasoning must fit inside their respective totals."};
    const cap = Math.min(8192, limits.maxOutput ?? Infinity);
    if (output > cap) return {error:"Output exceeds the " + cap.toLocaleString() + " token limit per call."};
    if (input + output > (limits.context ?? Infinity))
      return {error:"Input and output exceed this model’s " + limits.context.toLocaleString() + " token context."};
    if (!rate || ![rate.input,rate.output,rate.request,rate.cacheRead ?? rate.input,rate.reasoning ?? rate.output].every(valid))
      return {error:"No usable rates. Choose a listed model or refresh the catalog."};
    const perCall = (input-cache)*rate.input + cache*(rate.cacheRead ?? rate.input) +
      (output-reasoning)*rate.output + reasoning*(rate.reasoning ?? rate.output) + rate.request;
    const perAgent = perCall*calls, perHour = perAgent*agents;
    const count = calls*hours*agents, total = perCall*count;
    if (![count,perCall,perAgent,perHour,total].every(valid) || count > Number.MAX_SAFE_INTEGER || count === 0)
      return {error:"Check the size of the workload."};
    return {perCall,perAgent,perHour,count,total};
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {preset,project};
    return;
  }

  const catalog = window.paidCatalog;
  const popup = node("dialog");
  popup.id = "cost-estimate";
  popup.setAttribute("aria-labelledby","estimate-title");
  document.body.append(popup);
  function add(parent,tag,what,cls) {
    const child = node(tag,what,cls);
    parent.append(child);
    return child;
  }
  function button(parent,text,action,cls="flat") {
    const el = add(parent,"button",text,cls);
    el.type = "button";
    el.onclick = action;
    return el;
  }
  const header = add(popup,"div",null,"between");
  add(header,"h2","Estimate OpenRouter cost").id = "estimate-title";
  const close = button(header,"",()=>popup.close(),"icon");
  close.title = "Close estimate";
  close.setAttribute("aria-label",close.title);
  close.append(icon("x"));
  const modelBar = add(popup,"div",null,"cost-model");
  const model = add(modelBar,"input");
  model.id = "estimate-model";
  model.placeholder = "Search by model name or ID";
  model.maxLength = 128;
  model.setAttribute("aria-label","OpenRouter model to estimate");
  modelChoices(model,"model-list");
  const refresh = button(modelBar,"Refresh",async()=>{
    refresh.disabled = true;
    try { await catalog.load(true); }
    finally {refresh.disabled = false; update();}
  });
  refresh.title = "Fetch current public model prices without sending a prompt.";
  refresh.prepend(icon("reload"));
  const roles = add(popup,"div",null,"cost-roles");
  const price = add(popup,"p");
  price.id = "estimate-rate";
  const scenario = add(popup,"div",null,"cost-grid");
  function field(parent,key,label,choices) {
    const wrap = add(parent,"label",label);
    const el = add(wrap, choices ? "select" : "input");
    el.id = "estimate-" + key;
    if (choices) {
      for (const [key,name] of Object.entries(choices)) el.add(new Option(name,key));
      el.value = "medium";
    } else {
      el.type = "number";
      el.min = "0";
      el.step = "any";
      el.required = true;
    }
    return el;
  }
  const work = field(scenario,"work","Coding load",{light:"Light",medium:"Medium",heavy:"Heavy"});
  const effort = field(scenario,"effort","Simulated effort",{low:"Low",medium:"Medium",high:"High",xhigh:"Extra high"});
  work.title = "Load sets example input, output and requests. Edit the averages to match your coding sessions.";
  effort.title = "Simulate reasoning at 25%, 50%, 100% or 200% of visible output. No effort setting is sent to the model.";
  const inputs = {};
  inputs.agents = field(scenario,"agents","Agents");
  Object.assign(inputs.agents,{min:1,max:12,step:1,value:3});
  inputs.hours = field(scenario,"hours","Hours each");
  inputs.hours.value = "8";

  const result = add(popup,"div",null,"cost-result");
  result.setAttribute("role","status");
  const totals = {};
  for (const [key,label] of Object.entries({total:"Total · USD",perHour:"Team / hr",perAgent:"Agent / hr",perCall:"Per call"})) {
    const cell = add(result,"div",label);
    totals[key] = add(cell,"strong","—");
    totals[key].id = "estimate-" + key;
  }
  const summary = add(result,"div",null,"cost-summary");
  const assumptions = add(popup,"div",null,"between");
  add(assumptions,"strong","Average tokens per call");
  button(assumptions,"Reset assumptions",()=>{reset();update();});
  const tokens = add(popup,"div",null,"cost-grid");
  for (const [key,label] of Object.entries({input:"Total input",cache:"Of which cached",output:"Total output",reasoning:"Of which reasoning"}))
    inputs[key] = field(tokens,key,label);
  const cadence = add(popup,"div",null,"cost-cadence");
  inputs.calls = field(cadence,"calls","Calls / agent / hr");
  inputs.agents.title = "Compare equivalent workloads for 1–12 agents. Paid workers run one at a time.";
  inputs.hours.title = "Hours of activity per agent. Use 0.5 for half an hour.";
  inputs.input.title = "All prompt tokens per call, including cached tokens and context sent again.";
  inputs.output.title = "All generated tokens per call, including reasoning. Stratacode caps paid output at 8,192 tokens.";
  inputs.cache.title = "Cached reads are part of input. If no cache rate is listed, they use the normal input rate.";
  inputs.reasoning.title = "Reasoning is part of output. A separate rate replaces the output price for these tokens.";
  inputs.calls.title = "Average requests per active agent-hour, including any retries and reviews on this model.";
  add(cadence,"p","Edit these sample averages to match real usage. Changing load or effort resets them. Effort simulates reasoning tokens only.");
  add(popup,"div").id = "estimate-usage";
  add(popup,"p","One model at a time. Paid calls run serially. This projects equivalent work across agents and ignores run limits. No money is spent or limits changed.");
  add(popup,"p","Rates held constant. Excludes other models, tools, media, cache writes, credit purchase fees and retries outside the call count.");
  function reset() {
    for (const [key,value] of Object.entries(preset(work.value,effort.value))) inputs[key].value = value;
  }
  reset();
  function rates(rate) {
    return amount(rate.input*1e6) + " in · " + amount(rate.output*1e6) + " out / 1M tokens";
  }
  function update() {
    const id = model.value.trim();
    const values = Object.fromEntries(Object.entries(inputs).map(([k,el])=>[k,el.valueAsNumber]));
    const rate = catalog.rate(id,Math.ceil(values.input));
    const data = project(values,rate,catalog.limits(id));
    price.textContent = rate ? rates(rate) + " · " +
      (rate.cacheRead == null ? "cache at input rate" : amount(rate.cacheRead*1e6)+" cached / 1M") + " · " +
      (rate.reasoning == null ? "reasoning at output rate" : amount(rate.reasoning*1e6)+" reasoning / 1M") +
      " · " + amount(rate.request) + " request fee per call" +
      (catalog.tiered(id) ? ". Conditional rates use the current time and average prompt size." : "") : "";
    if (catalog.stale()) price.textContent = "Refresh failed. Using last loaded prices. " + price.textContent;
    for (const [key,el] of Object.entries(totals)) el.textContent = data.error ? "—" : amount(data[key]);
    summary.textContent = data.error || (values.agents + " × " + values.hours + " h × " + values.calls +
      " calls/hr ≈ " + data.count.toLocaleString("en-US",{maximumFractionDigits:4}) + " calls");
    summary.classList.toggle("invalid",!!data.error);
    for (const b of roles.children) b.setAttribute("aria-pressed",String(b.value === id));
    window.updateUsageEstimate?.(id,data.count ?? null);
  }
  popup.addEventListener("input",e=>{
    if (e.target===effort || e.target===work) reset();
    update();
  });
  popup.addEventListener("change", update);

  function roleIds(space) {
    const el = id => $((space ? "space-" : "")+id);
    if (el("provider").value==="openrouter") {
      const primary = el("model").value.trim();
      return [["Worker",el("agent").value.trim()||primary],["Orchestrator",primary],["Senior advisor",el("advisor").value.trim()]];
    }
    const ids = [];
    if ($(space?"space-mixed":"paid-workers").checked)
      ids.push(["Worker",$(space?"space-worker":"worker-model").value.trim()]);
    if (el("paid-advisor")?.checked) ids.push(["Senior advisor",el("advisor-model").value.trim()]);
    return ids;
  }
  function select(id) {
    model.value = id;
    modelChoices(model,"model-list");
    update();
  }
  for (const key of ["space","run"]) {
    const space = key==="space";
    const hint = $("rate-"+key);
    const source = $(space?"space-dialog":"run-settings");
    const marker = $(space?"space-paid-hint":"paid-fields");
    function inline() {
      if (marker.hidden) return;
      hint.replaceChildren();
      for (const [label,id] of roleIds(space)) {
        const rate = catalog.rate(id);
        const row = add(hint,"span",label + " · " + (rate ? rates(rate) +
          (rate.request ? " + " + amount(rate.request) + "/call" : "") +
          (catalog.tiered(id) ? " (base)" : "") : id ? "Rates unavailable" : "Choose a model"));
        row.title = id;
      }
    }
    source.addEventListener("input",inline);
    source.addEventListener("change",()=>queueMicrotask(inline));
    const observer = new MutationObserver(inline);
    for (const el of [source,marker]) observer.observe(el,{attributeFilter:["hidden","open"]});
    document.addEventListener("paid-catalog-ready",inline);
    $("estimate-"+key).title = "Compare projected OpenRouter costs without changing your model or spending limit.";
    $("estimate-"+key).onclick = ()=>{
      const assigned = roleIds(space).filter(([,id])=>id);
      roles.replaceChildren();
      if (assigned.length>1) for (const [label,id] of assigned) {
        const chip = button(roles,label,()=>select(id));
        chip.value = chip.title = id;
      }
      select(assigned[0]?.[1] || "");
      popup.showModal();
      popup.scrollTop = 0;
      catalog.load();
    };
  }
  $("estimate-browse").title = "Compare OpenRouter model prices and estimate a coding session. No API key needed.";
  $("estimate-browse").onclick = async () => {
    roles.replaceChildren();
    select("");
    popup.showModal();
    popup.scrollTop=0;
    await catalog.load(true);
    if (popup.open && !model.value) {
      const example = [...$("model-list").options].find(o=>o.value.startsWith("meta/muse-ember"));
      if (example) select(example.value);
      else model.focus();
    }
  };
  document.addEventListener("paid-catalog-ready",()=>{if (popup.open) update();});
})();
