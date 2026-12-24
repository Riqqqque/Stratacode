"use strict";
(() => {
  // Keep an observed paid cost separate from a projection at current rates.
  // Missing outcomes or token reports must never reduce the per-call averages.
  window.updateUsageEstimate = (model, count) => {
    const box = $("estimate-usage");
    box.replaceChildren();
    const data = snapshot.usage?.find(r=>r.provider==="openrouter" && r.model===model);
    if (!data?.calls) return;
    if (data.unknown_costs || data.calls!==data.token_calls || !Number.isFinite(data.cost_usd)) {
      box.textContent = "Some past calls have incomplete usage. No historical estimate is available.";
      return;
    }
    const average=data.cost_usd/data.calls;
    const text = data.calls.toLocaleString() + " recorded calls · " + amount(average) + " average" +
      (count>0 && Number.isFinite(count*average) ? " · " + amount(count*average) + " at past prices for this workload" : "");
    const button = node("button","Use my token averages","secondary");
    button.type="button";
    button.onclick=()=>{
      const avg = n=>Number((n/data.calls).toFixed(3));
      $("estimate-input").value=avg(data.input);
      $("estimate-output").value=avg(data.output);
      $("estimate-cache").value=data.measured===data.calls ? avg(data.cached) : 0;
      $("estimate-reasoning").value=0;
      $("estimate-input").dispatchEvent(new Event("input",{bubbles:true}));
      $("estimate-input").focus();
    };
    box.append(node("strong",text),button,node("small","Based on this model across all paid roles. Cache and reasoning subsets default to zero when unreported. Check the call rate and any price changes."));
  };
})();
