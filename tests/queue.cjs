// One offline desktop-bridge fixture. No model, microphone or API traffic.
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
    const fixture=window.fixture={
      providers:[{id:"codex",name:"ChatGPT",available:true,cloud:true},{id:"openrouter",name:"OpenRouter",available:true,paid:true}],
      chats:[{id:1,space:1,parent:null,title:"Fixture",status:"working",main:true},
        {id:2,space:1,parent:null,title:"Other",status:"idle"}],
      spaces:[{id:1,name:"Project",path:"fixture",settings}],runs:[],usage:[],router:{connected:true,limit:1,remaining:1}
    };
    window.calls=[];
    window.__TAURI__={event:{listen:async()=>{}},core:{invoke:async(cmd,args)=>{
      if(cmd==="snapshot") return structuredClone(fixture);
      if(cmd==="plan_usage") return {plan:"",eligible:true,windows:[],models:[model],efforts:{[model]:{options:["medium"]}}};
      if(cmd==="system_usage") return {};
      if(cmd==="router_models") return ["example/reviewer"];
      if(cmd==="chat_detail") return {messages:[],status:fixture.chats[args.id-1].status,tasks:[]};
      if(cmd==="quality_budget") return {minimum:6};
      if(cmd==="detail") return {...fixture.runs[0],config:{...settings,project:"fixture",chat:1}};
      if(["send_chat","steer","start"].includes(cmd)){
        window.calls.push({cmd,...args});
        if(window.failOnce){window.failOnce=false;throw Error("Offline failure");}
        if(cmd==="send_chat") fixture.chats[args.id-1].status="working";
        return 9;
      }
      throw Error("Unexpected command "+cmd);
    }}};
  });
  await page.goto(pathToFileURL(path.join(__dirname,"..","ui","index.html")).href);
  const calls=()=>page.evaluate(()=>window.calls);
  const input=page.locator("#chat-input");
  const checkRun=async()=>{await page.check("#consent");await page.click("#accept");};
  const idle=()=>page.evaluate(async()=>{window.fixture.chats[0].status="idle";await refresh();});
  await page.click('#history [data-chat="1"]');
  await page.click("#plain-chat");
  await input.fill("first");
  await input.press("Shift+Enter");
  assert.equal(await input.inputValue(),"first\n");
  await input.press("Enter");
  await page.waitForSelector("#alerts:not([hidden])");
  assert.match(await page.innerText("#alerts"),/queue the draft/);
  assert.equal(await input.inputValue(),"first\n");
  await input.press("Control+Enter");
  await page.check("#chat-consent");
  await page.click("#chat-accept");
  await page.waitForSelector("#queue-status");
  await input.fill("second");
  await page.click("#chat-send",{button:"right"});
  await page.waitForFunction(()=>document.querySelectorAll("#queue-items li").length===2);
  await input.fill("third");
  await input.press("Control+Enter");
  await page.click("#queue-details summary");
  await page.locator(".queue-cancel").last().click();
  assert.equal(await page.locator("#queue-items li").count(),2);
  await page.click('#history [data-chat="2"]');
  assert.deepEqual(await calls(),[]);
  await idle();
  await page.waitForFunction(()=>window.calls.length===1);
  await page.evaluate(()=>{window.failOnce=true;});
  await idle();
  await page.waitForSelector(".queue-retry");
  await page.evaluate(()=>refresh());
  assert.equal((await calls()).length,2);
  await page.click(".queue-retry");
  await page.waitForSelector("#message-queue",{state:"hidden"});
  assert.deepEqual((await calls()).map(c=>[c.id,c.text,c.effort]),[[1,"first","medium"],[1,"second","medium"],[1,"second","medium"]]);
  await page.evaluate(async()=>{
    window.fixture.chats[0].status="idle";
    window.fixture.runs=[{id:7,chat:1,project:"fixture",status:"running",title:"Testing"}];
    await refresh();
  });
  await page.click('#history [data-chat="1"]');
  await page.click("#start-code");
  await input.fill("steer");
  await input.press("Enter");
  await checkRun();
  await page.waitForFunction(()=>window.calls.length===4);
  assert.equal((await calls())[3].cmd,"steer");
  await input.fill("new run");
  await input.press("Control+Enter");
  await checkRun();
  await page.waitForSelector("#queue-status");
  assert.equal((await calls()).length,4);
  await page.evaluate(async()=>{window.fixture.runs[0].status="complete";await refresh();});
  await page.waitForFunction(()=>window.calls.length===5);
  assert.equal((await calls())[4].config.task,"new run");
  assert.equal((await calls())[4].paidConfirmed,false);
  await page.click("#run-options");
  await page.check("#paid-advisor");
  await page.fill("#advisor-model","example/reviewer");
  await page.fill("#paid-limit","1.00");
  await page.click("#run-done");
  await input.fill("paid");
  await page.click("#chat-send",{button:"right"});
  await page.click(".queue-review");
  await page.click('#confirm [value="cancel"]');
  await page.waitForSelector(".queue-review");
  assert.equal((await calls()).length,5);
  await page.click(".queue-review");
  await page.check("#paid-consent");
  await checkRun();
  await page.waitForFunction(()=>window.calls.length===6);
  assert.equal((await calls())[5].paidConfirmed,true);
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--renderer-process-limit=2"]});
  try {
    const page=await browser.newPage({viewport:{width:960,height:680},offline:true});
    page.setDefaultTimeout(3000);
    await check(page);
    console.log("Queue FIFO, chat switching, cancel, retry, steering and paid confirmation passed.");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
