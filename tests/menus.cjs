// Run with playwright-core on the Node module path and Microsoft Edge installed.
// Only the menu controller runs. No desktop bridge, profile or model is needed.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright-core");
const ui = name => path.join(__dirname, "..", "ui", name);

async function check(page) {
  const markup = fs.readFileSync(ui("index.html"), "utf8");
  await page.setContent(markup.replace(/<(?:link|script)\b[^>]*>(?:<\/script>)?/g, ""));
  for (const [,file] of markup.matchAll(/<link rel="stylesheet" href="([^"]+)"/g))
    await page.addStyleTag({path:ui(file)});
  await page.evaluate(() => {
    const route = document.querySelector("#chat-route");
    const art = document.querySelector(".prompt-art");
    const motion = document.querySelector("#motion-choice");
    const suggestions = document.querySelector("#codex-models");
    const input = document.querySelector("#model");
    const dialog = document.createElement("dialog");
    dialog.append(input);
    document.body.replaceChildren(route,art,motion,suggestions,dialog,document.querySelector("#skills-open"));
    Object.assign(route.style,{position:"fixed",right:"18px",bottom:"106px"});
    const models = document.querySelector("#chat-model");
    models.replaceChildren();
    for(let i=0;i<9;i++){
      const name = "Model " + i;
      models.add(new Option(name));
      suggestions.append(new Option(name));
    }
  });
  await page.addScriptTag({path:ui("menus.js")});
  const mode = page.locator("#motion-choice");
  const animated = () => page.locator(".prompt-art").evaluate(el=>el.getAnimations({subtree:true}).length>0);
  assert(await animated());
  await mode.selectOption("system");
  assert(!await animated());
  await mode.selectOption("subtle");
  assert(await animated());
  assert.equal(await page.locator("html").getAttribute("data-theme"),"focus");
  assert.equal(await page.locator("[data-theme-choice]").count(),0);
  const sample = page.locator("#skills-open");
  await sample.hover();
  assert.equal(await sample.evaluate(el=>getComputedStyle(el).animationName),"button-feedback");
  await mode.selectOption("off");
  assert.equal(await sample.evaluate(el=>getComputedStyle(el).animationName),"none");
  await mode.selectOption("subtle");
  await page.click("#chat-model");
  await page.waitForSelector("#chat-model:open");
  await page.waitForTimeout(180);
  const clear = await page.evaluate(()=>{
    const el=document.querySelector("#chat-model");
    const box=el.getBoundingClientRect();
    return [...el.options].every(opt=>{
      const r=opt.getBoundingClientRect();
      return r.top>=0 && r.bottom<box.top && r.left>=0 && r.right<=innerWidth;
    });
  });
  assert(clear,"The menu clipped or covered a control");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#chat-model"),"Model 8");
  await page.evaluate(()=>{
    window.modelChoices(document.querySelector("#model"),"codex-models");
    document.querySelector("dialog").showModal();
  });
  await page.fill("#model","del 4");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#model"),"Model 4");
  await page.click("#model");
  await page.keyboard.press("Escape");
  assert(await page.isVisible("dialog"));
  assert(await page.isHidden("#model-suggestions"));
  await page.fill("#model","custom-model");
  assert(await page.isHidden("#model-suggestions"));
  assert.equal(await page.inputValue("#model"),"custom-model");
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--renderer-process-limit=2"]});
  try {
    await check(await browser.newPage({viewport:{width:960,height:680},reducedMotion:"reduce"}));
    console.log("Menus, manual IDs and motion passed.");
  } finally {
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
