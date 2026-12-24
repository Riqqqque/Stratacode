// Run the real meter controller against all short visibility and IPC traces.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../ui/system.js"),"utf8");
async function check(code) {
  const start=new Function("document","invoke","setTimeout","clearTimeout",code);
  let samples=0, warm=0, steady=0;
  for(let i=0;i<4**6;i++){
    let listener, pending, timer, badDelay, label={textContent:"—"};
    const meter={dataset:{resource:"cpu"},querySelector:()=>label,style:{setProperty(){}}};
    const doc={hidden:false,querySelectorAll:()=>[meter],addEventListener:(type,f)=>{listener=f;}};
    const invoke=()=>new Promise((resolve,reject)=>{
      assert.equal(pending,undefined);
      pending={resolve,reject};
      samples++;
    });
    let next=800;
    start(doc,invoke,(fn,delay)=>{
      assert.equal(timer,undefined);
      if(delay!==next)badDelay={actual:delay,expected:next};
      assert(!doc.hidden);
      if(delay===800)warm++;else steady++;
      next=2000;
      return timer={fn};
    },()=>{timer=undefined;});
    assert(pending);
    let events=i;
    for(let j=0;j<6;j++,events>>=2){
      const kind=events%4;
      if(kind===0){
        doc.hidden=!doc.hidden;
        if(doc.hidden)next=800;
        listener();
      }else if(kind===1){
        if(timer) timer.fn();
      }else if(pending){
        if(kind===2)pending.resolve({cpu:73});else pending.reject(Error("unavailable"));
        pending=undefined;
        await Promise.resolve();
        assert.equal(label.textContent,kind===2?"73%":"—");
      }
      assert.equal(badDelay,undefined);
      assert(!(pending&&timer));
      assert.equal(Boolean(timer),!doc.hidden&&!pending);
    }
  }
  assert(warm>0 && steady>0);
  return {samples,warm,steady};
}
(async()=>{
  const counts=await check(source);
  await assert.rejects(check(source.replace("warming ? 800 : 2000","800")),assert.AssertionError);
  console.log("4096 meter traces passed; constant fast polling rejected",counts);
})().catch(e=>{console.error(e);process.exitCode=1});
