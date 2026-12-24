"use strict";
(() => {
  // Provider and model IDs are untrusted. Only local, prepackaged marks may be selected.
  const vendors=new Map(Object.entries({
    openai:"openai",codex:"openai",google:"google",
    opencode:"opencode",musecode:"meta","muse-code":"meta",xai:"xai",grok:"xai",
    meta:"meta","meta-llama":"meta",qwen:"qwen","z-ai":"zai",mistralai:"mistral",
    deepseek:"deepseek","x-ai":"xai",nvidia:"nvidia",moonshotai:"moonshot",
    openrouter:"openrouter",amazon:"aws",minimax:"minimax",tencent:"tencent",
    cohere:"cohere",perplexity:"perplexity",xiaomi:"xiaomimimo",bytedance:"bytedance",
    "bytedance-seed":"bytedance",baidu:"baidu",stepfun:"stepfun",microsoft:"microsoft",
    antigravity:"antigravity",devin:"devin",ollama:"ollama"
  }));
  function brand(id){
    const value=String(id||"").trim().toLowerCase();
    if(value.startsWith("acp:"))return vendors.get(value.split(":")[1]);
    if(value.includes("/"))return vendors.get(value.split("/",1)[0]);
    if(/^(?:gpt-|chatgpt\b|codex-|o[1-9]\b)/.test(value))return "openai";
    if(/^muse-/.test(value))return "meta";
    if(/^gemini-/.test(value))return "google";
    if(/^grok-/.test(value))return "xai";
    if(/^kimi-/.test(value))return "moonshot";
    if(/^glm-/.test(value))return "zai";
    if(/^mistral-/.test(value))return "mistral";
    if(/^qwen\d/.test(value))return "qwen";
    return vendors.get(value.split(/[-:]/,1)[0])||vendors.get(value);
  }
  window.brandModel=(el,id)=>{
    const mark=brand(id);
    if(mark)el.dataset.brand=mark;
    else delete el.dataset.brand;
  };
  for(const el of document.querySelectorAll("#router-card h2,#paid-fields h2"))brandModel(el,"openrouter");
})();
