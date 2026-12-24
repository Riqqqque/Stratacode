// Offline picker regression test. No account, keys, network or desktop bridge.
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {chromium}=require("playwright-core");
const ui=name=>path.join(__dirname,"..","ui",name);

async function check(page){
  const html=fs.readFileSync(ui("index.html"),"utf8");
  await page.setContent(html.replace(/<(?:link|script)\b[^>]*>(?:<\/script>)?/g,""));
  await page.evaluate(()=>{
    const byId=id=>document.getElementById(id);
    const visible=["worker-model","paid-limit","limit-presets","router-models","models-status",
      "space-models-status","space-models","model-list","motion-choice","agent","model","codex-models"];
    document.body.replaceChildren(...visible.map(byId));
    byId("worker-model").disabled=byId("paid-limit").disabled=false;
    byId("codex-models").append(new Option("Example","example"));
    window.calls=[];
    window.invoke=async cmd=>{
      window.calls.push(cmd);
      if(window.fail)throw Error("offline");
      const rate={input:8e-6,output:4e-5,request:0,reasoning:null,cacheRead:4e-7};
      return ["example/old",{id:"openai/gpt-6.3-astra",rate,context:1050000,maxOutput:128000,
        overrides:[{min:272000,rate:{input:16e-6,output:6e-5,cacheRead:8e-7}}]},
        {id:"meta/muse-ember-1.1",rate:{...rate,input:7e-8,output:35e-8}},
        {id:"meta/muse-ember",rate:{...rate,input:-1}},
        {id:"anthropic/claude-sonnet-5.6",rate:{...rate,input:2e-6,output:1e-5}},
        {id:"test/"+("long-".repeat(24)),rate:{...rate,input:0,output:0,request:0.01}},
        {id:"test/scheduled",rate,overrides:[{start:1500,end:100,rate:{input:7e-8}},
          {start:100,end:1500,rate:{input:8e-8}},{min:10,rate:{output:7e-7}},{min:5,rate:{output:6e-7}}]}];
    };
  });
  for(const file of ["menus.css","paid.css","brands.css"])await page.addStyleTag({path:ui(file)});
  for(const file of ["brands.js","menus.js","paid.js"])await page.addScriptTag({path:ui(file)});
  assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  await page.evaluate(async()=>{
    await Promise.all([paidCatalog.load(),paidCatalog.load()]);
    await paidCatalog.load();
  });
  assert.deepEqual(await page.evaluate(()=>window.calls),["router_models"]);
  assert.deepEqual(await page.evaluate(()=>{
    const id="openai/gpt-6.3-astra";
    return [paidCatalog.rate(id,272000),paidCatalog.rate(id,272001),paidCatalog.tiered(id),
      paidCatalog.limits(id),paidCatalog.rate("meta/muse-ember"),paidCatalog.rate("example/old"),
      paidCatalog.rate("custom/manual"),paidCatalog.rate("test/scheduled",11).output];
  }),[{input:8e-6,output:4e-5,request:0,reasoning:null,cacheRead:4e-7},
    {input:16e-6,output:6e-5,request:0,reasoning:null,cacheRead:8e-7},true,
    {context:1050000,maxOutput:128000},null,null,null,7e-7]);
  assert.equal(await page.inputValue("#paid-limit"),"");
  assert.equal(await page.inputValue("#worker-model"),"");
  await page.click("#worker-model");
  const options=page.locator("#model-suggestions [data-value]");
  assert.deepEqual(await options.evaluateAll(rows=>rows.map(r=>r.dataset.value)),
    ["anthropic/claude-sonnet-5.6","openai/gpt-6.3-astra","meta/muse-ember-1.1"]);
  assert.deepEqual(await options.evaluateAll(rows=>rows.map(r=>r.getAttribute("data-brand"))),[null,"openai","meta"]);
  assert.deepEqual(await page.evaluate(()=>["grok","opencode","musecode","muse-code","claude"].map(id=>{
    const el=document.createElement("span");
    brandModel(el,id);
    return el.getAttribute("data-brand");
  })),["xai","opencode","meta","meta",null]);
  assert.deepEqual(await options.locator("small").allTextContents(),["$2 in · $10 out","$8 in · $40 out","$0.07 in · $0.35 out"]);
  assert.match(await options.nth(1).getAttribute("title"),/per million tokens/);
  await page.click("#suggestion-more");
  assert.equal(await options.count(),7);
  assert.equal(await page.locator('[data-value="example/old"]').getAttribute("data-brand"),null);
  assert.equal(await page.locator('[data-value="example/old"] small').textContent(),"Rates unavailable");
  assert.match(await page.locator('[data-value^="test/long"] small').textContent(),/\$0\.01\/request/);
  assert(await options.evaluateAll(rows=>{
    const origin=rows[0].querySelector("span").getBoundingClientRect().left;
    return rows.every(r=>{
      const model=r.querySelector("span").getBoundingClientRect(),fee=r.querySelector("small").getBoundingClientRect();
      return r.scrollWidth<=r.clientWidth && model.bottom<=fee.top && Math.abs(model.left-origin)<1 && Math.abs(fee.left-origin)<1;
    });
  }));
  await page.fill("#worker-model","muse ember");
  assert.equal(await options.count(),2);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#worker-model"),"meta/muse-ember-1.1");
  assert.equal(await page.getAttribute("#worker-model","data-brand"),"meta");
  await page.fill("#worker-model","chatgpt");
  await options.first().locator("small").click();
  assert.equal(await page.inputValue("#worker-model"),"openai/gpt-6.3-astra");
  assert.equal(await page.getAttribute("#worker-model","data-brand"),"openai");
  await page.click("#limit-presets button[value='5']");
  assert.equal(await page.inputValue("#paid-limit"),"5.00");
  await page.fill("#paid-limit","3.15");
  assert.equal(await page.locator("#limit-presets [aria-pressed=true]").count(),0);
  await page.evaluate(()=>{window.fail=true;return paidCatalog.load(true);});
  assert.equal(await page.evaluate(()=>paidCatalog.stale()),true);
  assert.match(await page.textContent("#space-models-status"),/last loaded/);
  assert.equal(await page.inputValue("#paid-limit"),"3.15");
  assert.equal(await page.inputValue("#worker-model"),"openai/gpt-6.3-astra");
  await page.evaluate(()=>{
    for(const id of ["agent","model"])modelChoices(document.getElementById(id),"codex-models");
  });
  await page.click("#agent");
  await options.first().click();
  assert.equal(await page.inputValue("#agent"),"auto");
  await page.click("#model");
  assert.equal(await options.count(),1);
  assert.equal(await options.first().getAttribute("data-value"),"example");
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--renderer-process-limit=2"]});
  try{
    const page=await browser.newPage({viewport:{width:960,height:680}});
    page.setDefaultTimeout(3000);
    await check(page);
    console.log("Paid picker, manual amounts, catalog fallback and worker role controls passed.");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
