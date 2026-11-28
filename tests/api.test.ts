import test from "node:test";import assert from "node:assert/strict";import {asList} from "../src/flagsmith/api.js";import {runPreflight} from "../src/flagsmith/preflight.js";
test("response helper accepts arrays",()=>assert.equal(asList([{id:1},{id:2}]).length,2));
test("response helper accepts paginated results",()=>assert.equal(asList({count:2,results:[{id:1},{id:2}]}).length,2));
test("response helper fails closed on unknown shape",()=>assert.deepEqual(asList({unexpected:[{id:1}]}),[]));
test("preflight passes only when warehouse and experiment endpoints are ready",async()=>{const r=await runPreflight({warehouseConnections:async()=>[{status:"Connected"}],experimentMetrics:async()=>[],experiments:async()=>[]});assert.equal(r.warehouseConnected,true);assert.equal(r.metricsReadable,true);assert.equal(r.experimentsReadable,true);});
test("preflight blocks Pending Connection",async()=>{const r=await runPreflight({warehouseConnections:async()=>[{status:"Pending Connection"}],experimentMetrics:async()=>[],experiments:async()=>[]});assert.equal(r.warehouseConnected,false);assert.match(r.note,/not Connected/i);});
test("preflight blocks unavailable experimentation endpoint",async()=>{const r=await runPreflight({warehouseConnections:async()=>[{status:"Connected"}],experimentMetrics:async()=>{throw new Error("403 Forbidden");},experiments:async()=>[]});assert.equal(r.warehouseConnected,false);assert.equal(r.metricsReadable,false);assert.match(r.note,/unblock access/i);});

import {FlagsmithApi} from "../src/flagsmith/api.js";

test("Flagsmith API refuses an absolute URL outside its configured origin before sending credentials",async()=>{
 const original=globalThis.fetch;let called=false;
 globalThis.fetch=async()=>{called=true;return new Response("unexpected",{status:200});};
 try{
  const api=new FlagsmithApi({apiKey:"sensitive-test-key",environmentKey:"env"});
  await assert.rejects(()=>api.get("https://attacker.example/collect"),/outside the configured HTTPS API origin/);
  assert.equal(called,false);
 }finally{globalThis.fetch=original;}
});
test("Flagsmith API refuses URL userinfo even when the origin matches",async()=>{
 const original=globalThis.fetch;let called=false;
 globalThis.fetch=async()=>{called=true;return new Response("unexpected",{status:200});};
 try{
  const api=new FlagsmithApi({apiKey:"test",environmentKey:"env"});
  await assert.rejects(()=>api.get("https://attacker@api.flagsmith.com/api/v1/projects/1/"),/outside the configured HTTPS API origin/);
  assert.equal(called,false);
 }finally{globalThis.fetch=original;}
});
test("Flagsmith API rejects non-HTTPS configured origins",()=>{
 assert.throws(()=>new FlagsmithApi({apiKey:"test",environmentKey:"env",apiUrl:"http://api.flagsmith.com"}),/HTTPS/);
});
test("Flagsmith API requests refuse redirects while carrying management credentials",async()=>{
 const original=globalThis.fetch;let redirect:string|undefined;
 globalThis.fetch=async(_input,init)=>{redirect=init?.redirect;return new Response(JSON.stringify([]),{status:200,headers:{"content-type":"application/json"}});};
 try{
  const api=new FlagsmithApi({apiKey:"test",environmentKey:"env"});
  await api.experiments();
  assert.equal(redirect,"error");
 }finally{globalThis.fetch=original;}
});
test("Flagsmith resource lookup follows every same-origin pagination page",async()=>{
 const original=globalThis.fetch;const urls:string[]=[];
 globalThis.fetch=async(input,init)=>{const url=String(input);urls.push(url);return new Response(JSON.stringify(urls.length===1?{results:[{id:1}],next:"https://api.flagsmith.com/api/v1/environments/env/experiments/?page=2"}:{results:[{id:2}],next:null}),{status:200,headers:{"content-type":"application/json"}});};
 try{const api=new FlagsmithApi({apiKey:"test",environmentKey:"env"});const result=await api.experiments();assert.deepEqual(result.map(x=>x.id),[1,2]);assert.equal(urls.length,2);}finally{globalThis.fetch=original;}
});
test("Flagsmith pagination refuses a cross-origin next link before sending credentials",async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({results:[{id:1}],next:"https://attacker.example/steal"}),{status:200});};
 try{const api=new FlagsmithApi({apiKey:"test",environmentKey:"env"});await assert.rejects(api.experiments(),/unsafe next-page URL/);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});
test("Flagsmith pagination rejects repeated next links",async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(input)=>{calls++;return new Response(JSON.stringify({results:[{id:calls}],next:String(input)}),{status:200});};
 try{const api=new FlagsmithApi({apiKey:"test",environmentKey:"env"});await assert.rejects(api.experiments(),/repeated a page URL/);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});

test("Flagsmith experiment result methods call the environment-scoped refresh and read endpoints",async()=>{
 const original=globalThis.fetch;const seen:Array<{url:string;method:string}>=[];
 globalThis.fetch=async(input,init)=>{seen.push({url:String(input),method:String(init?.method||"GET")});return new Response(JSON.stringify({accepted:true}),{status:202,headers:{"content-type":"application/json"}});};
 try{
  const api=new FlagsmithApi({apiKey:"test",environmentKey:"environment-key"});
  await api.refreshExperimentResults(1716);await api.experimentResults(1716);
  assert.deepEqual(seen.map(x=>x.method),["POST","GET"]);
  assert.match(seen[0]!.url,/environments\/environment-key\/experiments\/1716\/results\/refresh\/$/);
  assert.match(seen[1]!.url,/environments\/environment-key\/experiments\/1716\/results\/$/);
 }finally{globalThis.fetch=original;}
});
