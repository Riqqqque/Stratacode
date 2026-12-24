"use strict";
(() => {
  const ids = ["codex","claude","opencode","grok","musecode","antigravity"];
  window.accountIds = ids;
  const short = {codex:"Codex CLI",claude:"Claude Code",opencode:"OpenCode",grok:"Grok Build",musecode:"Muse Code",antigravity:"Antigravity"};
  window.cliRoles={grok:"Grok Build",opencode:"OpenCode",musecode:"Muse Code",antigravity:"Antigravity"};
  const instructions = {
    codex:"Sign in through Codex with ChatGPT. The active subscription and requested model are checked before dispatch.",
    claude:"Sign in through Claude Code. For automatic Claude roles, select an Anthropic model through OpenRouter.",
    opencode:"Use the OpenCode sign-in flow. Check the selected provider and Go balance settings before sharing prompts.",
    grok:"Use Grok’s own sign-in. Check /usage and any pay-per-use settings. For API roles, look for xAI models.",
    musecode:"Use muse login in Muse Code. An API key can override your plan. Look for Meta models in the paid picker.",
    antigravity:"Use the Google sign-in flow. Check /usage and turn off extra credits. Gemini models are also available through OpenRouter."
  };
  const status = $("account-status"), button=$("detect-clis");
  let loading=false, tools;
  async function run(id,action,el){
    el.disabled=true;
    status.textContent="Opening "+short[id]+"…";
    try {
      const result = await invoke("account_action",{id,action});
      status.textContent = result;
      if(id==="codex" && action==="check")await refreshPlan();
    } catch(e) {status.textContent=String(e);}
    finally {el.disabled=false;}
  }
  function render(){
    const list = $("account-list");
    list.replaceChildren();
    for (const id of ids){
      const row=node("div",null,"account-row");
      const entry=tools?.[id], installed=entry?.installed;
      const label=node("div");
      const name=node("strong",short[id]);
      window.brandModel?.(name,id);
      const kind=id==="codex"?"Subscription":entry?.acp?"Linked roles":"Handoff";
      label.append(name,node("small",kind+" · "+(entry?(installed?"CLI detected":"CLI not found"):"Detection unavailable")));
      row.append(label);
      const add=(text,action,title)=>{
        const btn=node("button",text,"flat");
        btn.type="button";
        btn.title=title;
        btn.onclick=()=>run(id,action,btn);
        row.append(btn);
      };
      if(installed){
        if(entry.canCheck)add("Check","check","Check account access with the official tool without sending a model prompt.");
        add("Sign in","login","Open the official sign-in flow. Stratacode never asks for your password.");
        add("Open","open","Open "+short[id]+" in a separate terminal without sending a prompt.");
      }
      add("Setup","docs",instructions[id]+" Open the official documentation.");
      list.append(row);
    }
  }
  async function load(){
    if(loading)return;
    loading=button.disabled=true;
    status.textContent="Checking installed command-line tools…";
    try{
      tools=await invoke("account_tools");
      status.textContent="CLI detection checks installation. Use Check or open the tool to verify sign-in. No model prompts are sent.";
    }catch(e){tools={};status.textContent=String(e);}
    finally{render();loading=button.disabled=false;}
  }
  button.onclick=load;
  window.showAccounts=()=>{if(!tools)load();};
  window.handoffAccount=id=>{
    const btn=$("open-handoff-cli");
    btn.hidden=!ids.includes(id)||id==="codex";
    if(btn.hidden)return;
    btn.textContent="Open "+short[id];
    btn.title=instructions[id]+" Paste the reviewed prompt manually.";
    btn.onclick=async()=>{
      btn.disabled=true;
      try {await invoke("account_action",{id,action:"open"});}
      catch(e){error(String(e)+" See Providers for setup.");}
      finally{btn.disabled=false;}
    };
  };
})();
