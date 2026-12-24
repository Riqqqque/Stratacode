// Exercise the bundled UI in Edge with a simulated desktop bridge.
// No model, account, disk-backed profile, microphone or Windows shortcut is used.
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
    const snapshot={
      providers:[{id:"codex",name:"ChatGPT",available:true}],
      chats:[{id:1,space:1,parent:null,title:"Second",status:"working"},
        {id:2,space:1,parent:null,title:"First",status:"idle"}],
      spaces:[{id:1,name:"Zulu",settings,path:"zulu"},{id:2,name:"Alpha",settings,path:"alpha"}],
      runs:[],usage:[]
    };
    window.voices=[];
    window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(cmd,args)=>{
      if(cmd==="snapshot")return structuredClone(snapshot);
      if(cmd==="plan_usage")return {plan:"",eligible:true,windows:[],models:[model],efforts:{[model]:{options:["medium"]}}};
      if(cmd==="system_usage")return {};
      if(cmd==="voice_typing"){
        window.voices.push(document.activeElement.id);
        throw Error("Focus the prompt and press Win + H.");
      }
      if(cmd==="rename_chat"){
        snapshot.chats.find(c=>c.id===args.id).title=args.title;
        return;
      }
      if(cmd==="delete_chat"){
        snapshot.chats=snapshot.chats.filter(c=>c.id!==args.id);
        return;
      }
      throw Error("Unexpected command "+cmd);
    }}};
  });
  await page.goto(pathToFileURL(path.join(__dirname,"..","ui","index.html")).href);
  const click=s=>page.locator(s).first().click();
  const projects=()=>page.locator("#history [data-space]").allTextContents();
  const chats=()=>page.locator("#history [data-chat]").allTextContents();
  await page.waitForSelector("#history [data-space]");
  assert.equal(await page.getAttribute("#start-code","aria-pressed"),"true");
  await page.fill("#chat-input","Editable draft");
  for (const code of [true,false]) {
    if(!code)await click("#plain-chat");
    await click("#dictate");
    await page.waitForSelector("#alerts:not([hidden])");
    assert.match(await page.innerText("#alerts"),/Win \+ H/);
    assert.equal(await page.inputValue("#chat-input"),"Editable draft");
    await click("#alerts button");
  }
  assert.deepEqual(await page.evaluate(()=>window.voices),["chat-input","chat-input"]);
  const project='[data-space="1"]', chat='[data-chat="2"]';
  assert.equal(await page.locator(project+" .working").count(),0);
  assert.equal(await page.locator("#history [data-chat] .working i").count(),3);
  await click(project);
  assert.equal(await page.locator(project+" .working i").count(),3);
  await click(project);
  await click("#sidebar-order");
  await page.selectOption("#sort-mode","alpha");
  assert.deepEqual(await projects(),["Alpha","Zulu"]);
  assert.deepEqual(await chats(),["First","Second"]);
  await page.selectOption("#status-filter","working");
  assert.deepEqual(await chats(),["Second"]);
  await page.selectOption("#status-filter","all");
  await page.keyboard.press("Escape");
  await page.locator(chat).press("Alt+ArrowDown");
  assert.deepEqual(await chats(),["Second","First"]);
  await page.waitForTimeout(210);
  const first=page.locator("#history [data-chat]").first();
  await first.dragTo(page.locator(chat),{targetPosition:{x:12,y:27}});
  assert.deepEqual(await chats(),["First","Second"]);
  await page.reload();
  await page.waitForSelector(chat);
  assert.equal(await page.inputValue("#sort-mode"),"manual");
  assert.deepEqual(await chats(),["First","Second"]);
  await click("#sidebar-order");
  await page.selectOption("#sort-mode","default");
  assert.deepEqual(await projects(),["Zulu","Alpha"]);
  assert.deepEqual(await chats(),["Second","First"]);
  await page.keyboard.press("Escape");
  const menu=async(sel,name)=>{
    await page.locator(sel).click({button:"right"});
    await page.getByRole("menuitem",{name,exact:true}).click();
  };
  await menu(project,"Project settings");
  const offsets=await page.locator("#space-dialog .route-control").evaluateAll(rows=>rows.map(row=>{
    const center=sel=>{const r=row.querySelector(sel).getBoundingClientRect();return r.y+r.height/2};
    return center("select")-center("svg");
  }));
  assert.equal(offsets.length,3);
  assert(offsets.every(x=>Math.abs(x)<=1));
  await page.keyboard.press("Escape");
  await menu(chat,"Rename chat");
  await page.fill("#sidebar-edit input","Revised");
  await click("#sidebar-edit button[type=submit]");
  await page.waitForSelector("#sidebar-edit",{state:"detached"});
  assert.deepEqual(await chats(),["Second","Revised"]);
  await menu(chat,"Delete chat");
  await click("#sidebar-edit button[type=submit]");
  await page.waitForSelector(chat,{state:"detached"});
  assert.deepEqual(await chats(),["Second"]);
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--renderer-process-limit=2"]});
  try {
    const page=await browser.newPage({viewport:{width:960,height:680},offline:true});
    page.setDefaultTimeout(3500);
    await check(page);
    console.log("Sidebar, project controls, dictation focus and fallback passed.");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
