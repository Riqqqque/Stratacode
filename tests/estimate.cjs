"use strict";
const assert = require("node:assert/strict");
const {project,preset} = require("../ui/estimate.js");
const usage = {agents:3,hours:8,calls:10,input:10000,cache:2000,output:1000,reasoning:300};
const rate = {input:2e-6,output:8e-6,cacheRead:0.5e-6,reasoning:5e-6,request:0.001};
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-10, a+" vs "+b);
const data = project(usage,rate);
assert.equal(data.count,240);
// 8000 fresh, 2000 cached, 700 visible, 300 reasoning + one fixed fee.
near(data.perCall,0.0251);
near(data.perAgent,0.251);
near(data.perHour,0.753);
near(data.total,6.024);
near(project(usage,{...rate,cacheRead:null,reasoning:null}).total,6.96);
near(project(usage,{...rate,cacheRead:0,reasoning:0}).perCall,0.0226);
near(project(usage,{input:0,output:0,request:0}).total,0);
near(project({...usage,agents:1,hours:0.5},rate).count,5);
assert.equal(project({...usage,agents:12},rate).count,960);
assert.equal(project(usage,rate,{context:11000,maxOutput:1000}).count,240);
for(const change of [{agents:0},{agents:13},{agents:2.5},{hours:Infinity},{hours:0},
  {cache:10001},{reasoning:1001},{output:8193},{calls:NaN},{calls:-1},{input:0},
  {input:NaN},{output:-1},{cache:-1},{hours:1e200}])
  assert.ok(project({...usage,...change},rate).error);
for (const r of [null,{}, {...rate,input:NaN},{...rate,request:-1},{...rate,output:Infinity}])
  assert.ok(project(usage,r).error);
for (const cap of [{context:10999},{maxOutput:999}]) assert.ok(project(usage,rate,cap).error);
for (const load of ["light","medium","heavy"]) {
  let previous = 0;
  for (const effort of ["low","medium","high","xhigh"]) {
    const cost = project({...usage,...preset(load,effort)},rate);
    assert.ok(cost.total > previous);
    previous = cost.total;
  }
}
console.log("Estimate checks passed");

// Independent calculation in integer billionths of a dollar. These are
// fixed catalog fixtures, never a fallback for missing or live prices.
for(const [input,output,cacheRead] of [[70,350,2],[100,500,4],[8000,40000,400],[16000,60000,800]]){
  const prices={input:input/1e9,output:output/1e9,cacheRead:cacheRead/1e9,request:0};
  for(const work of ["light","medium","heavy"])for(const effort of ["low","medium","high","xhigh"]){
    for(const agents of [1,3,12])for(const hours of [1,8,24]){
      const task={...preset(work,effort),agents,hours};
      for(const cached of [0,task.input/2,task.input]){
        const plan={...task,cache:cached};
        const calls=BigInt(agents*hours*task.calls);
        const full=BigInt(input)*BigInt(task.input)+BigInt(output)*BigInt(task.output);
        const rebate=BigInt(input-cacheRead)*BigInt(cached);
        near(project(plan,prices).total, Number(calls*(full-rebate))/1e9);
      }
    }
  }
}
console.log("1296 fixed-point comparisons passed");
