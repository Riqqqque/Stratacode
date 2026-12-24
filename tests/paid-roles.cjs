// Exercise the real UI against an offline bridge. No provider or model request leaves the page.
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright-core");

async function check(page) {
  const errors = [];
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const model="gpt-6.2-sol";
    const settings={provider:"codex",model,advisor:"gpt-6.3-astra",agent:"auto",budget:24,limit:4,test:"git"};
    const space={id:1,name:"Fixture",path:"fixture",settings};
    const snapshot={
      providers:[{id:"codex",name:"ChatGPT",available:true,cloud:true},
        {id:"openrouter",name:"OpenRouter",available:true,paid:true}],
      chats:[],spaces:[space],runs:[],usage:[],router:{connected:true,limit:1,remaining:1}
    };
    window.starts=[];
    window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(cmd,args)=>{
      if(cmd==="snapshot")return structuredClone(snapshot);
      if(cmd==="plan_usage")return {plan:"",eligible:true,windows:[],models:[model],efforts:{[model]:{options:["medium"]}}};
      if(cmd==="system_usage")return {};
      if(cmd==="account_tools")return {musecode:{acp:true,installed:true}};
      if(cmd==="router_models")return ["example/reviewer","example/worker"];
      if(cmd==="save_space"){space.settings=structuredClone(args.settings);return;}
      if(cmd==="quality_budget")return {minimum:6};
      if(cmd==="start"){window.starts.push(structuredClone(args));throw Error("Offline test intercepted start");}
      throw Error("Unexpected command "+cmd);
    }}};
  });
  await page.goto(pathToFileURL(path.join(__dirname,"..","ui","index.html")).href);
  const openProject=async()=>{
    await page.click('#history [data-space="1"]',{button:"right"});
    await page.getByRole("menuitem",{name:"Project settings"}).click();
  };
  await openProject();
  await page.click("#space-advisor");
  await page.click('[data-value="acp:musecode:default"]');
  assert.equal(await page.inputValue("#space-limit"),"1");
  await page.click("#space-save");
  await page.waitForSelector("#space-dialog",{state:"hidden"});
  await page.fill("#project","fixture");
  await page.fill("#chat-input","Review this fixture");
  await page.click("#chat-send");
  await page.waitForSelector("#confirm[open]");
  assert.match(await page.innerText("#billing"),/acp:musecode:default/);
  assert.match(await page.innerText("#consent-label"),/overages/);
  await page.click('#confirm [value="cancel"]');
  assert.equal(await page.evaluate(()=>starts.length),0);
  await page.fill("#project","");
  await page.keyboard.press("Tab");
  await openProject();
  await page.fill("#space-advisor","gpt-6.3-astra");
  await page.keyboard.press("Tab");
  await page.check("#space-paid-advisor");
  await page.fill("#space-advisor-model","example/reviewer");
  await page.keyboard.press("Tab");
  assert.equal(await page.inputValue("#space-limit"),"1");
  assert(await page.isDisabled("#space-limit"));
  assert(await page.isHidden("#space-advisor"));
  assert(await page.isEnabled("#space-agent"));
  await page.click("#space-save");
  await page.waitForSelector("#space-dialog",{state:"hidden"});
  await openProject();
  assert(await page.isChecked("#space-paid-advisor"));
  assert.equal(await page.inputValue("#space-advisor-model"),"example/reviewer");
  await page.keyboard.press("Escape");
  await page.fill("#project","fixture");
  await page.fill("#chat-input","Review this fixture");
  await page.click("#run-options");
  assert(await page.isChecked("#paid-advisor"));
  assert(!await page.isChecked("#paid-workers"));
  assert.equal(await page.inputValue("#advisor-model"),"example/reviewer");
  await page.uncheck("#paid-advisor");
  assert.equal(await page.inputValue("#advisor"),"gpt-6.3-astra");
  assert(await page.isDisabled("#paid-limit"));
  await page.check("#paid-advisor");
  await page.fill("#paid-limit","0.50");
  await page.click("#run-done");
  await page.click("#chat-send");
  await page.waitForSelector("#alerts:not([hidden])");
  assert.match(await page.innerText("#alerts"),/key allowance exceeds/);
  await page.click("#run-options");
  await page.fill("#paid-limit","1.00");
  await page.click("#run-done");
  await page.click("#chat-send");
  await page.waitForSelector("#confirm[open]");
  const review=await page.innerText("#paid-review");
  assert.match(review,/Paid senior advisor · example\/reviewer/);
  assert.match(review,/Codex worker · auto/);
  assert.match(review,/every independent review/);
  await page.check("#consent");
  await page.click("#accept");
  assert(await page.isVisible("#confirm"));
  await page.click('#confirm [value="cancel"]');
  await page.click("#run-options");
  await page.check("#paid-workers");
  assert.equal(await page.inputValue("#paid-limit"),"");
  await page.fill("#worker-model","example/worker");
  await page.fill("#paid-limit","1.00");
  await page.click("#run-done");
  await page.click("#chat-send");
  await page.waitForSelector("#confirm[open]");
  assert.match(await page.innerText("#paid-review"),/Paid worker · example\/worker/);
  assert(!await page.isChecked("#consent"));
  assert.deepEqual(await page.evaluate(()=>window.starts),[]);
  await page.check("#consent");
  await page.check("#paid-consent");
  await page.click("#accept");
  await page.waitForFunction(()=>window.starts.length===1);
  const [{config,paidConfirmed}]=await page.evaluate(()=>window.starts);
  assert(paidConfirmed && config.confirmed);
  assert.equal(config.provider,"codex");
  assert.equal(config.paid_advisor,"example/reviewer");
  assert.equal(config.advisor,"gpt-6.3-astra");
  assert.equal(config.worker_model,"example/worker");
  assert.equal(config.paid_limit_cents,100);
  assert.equal(config.limit,1);
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--renderer-process-limit=2"]});
  try {
    const page=await browser.newPage({viewport:{width:960,height:680},offline:true});
    page.setDefaultTimeout(4500);
    await check(page);
    console.log("Paid advisor selection, worker pairing, allowance and consent passed.");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
