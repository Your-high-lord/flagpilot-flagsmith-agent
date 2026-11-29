import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {resolve,extname} from "node:path";
import {chromium} from "playwright";
const root=resolve("demo");
const sha="a".repeat(40);
const report={
 pullRequest:{url:"https://github.com/example/app/pull/12",title:"Example checkout change",changedFiles:["src/checkout.ts"],reportedChangedFileCount:1,truncated:false,headSha:sha,baseSha:"b".repeat(40),draft:false,baseRef:"main",defaultBranch:"main"},
 review:{verdict:"ready_for_experiment",changeSummary:"A button label changed.",experimentOpportunity:"Test the copy.",hypothesis:"Clearer copy increases completed checkout.",flag:{name:"fp_checkout_copy",purpose:"Choose checkout copy.",safeDefault:"control"},variants:[{key:"control",label:"Continue",allocation:50},{key:"treatment",label:"Review order",allocation:50}],metric:{name:"Checkout complete",eventName:"checkout_completed",trigger:"Successful checkout.",instrumentation:"present"},instrumentationPlan:{status:"verified",eventName:"checkout_completed",trigger:"Checkout success.",properties:[],recommendation:"Reuse event."},implementationPlan:{status:"manual_review_required",summary:"Manual review.",steps:[],tests:[],patch:"",patchNote:"Manual review."},codeTargets:[{file:"src/checkout.ts",reason:"Button.",suggestedChange:"Use a flag."}],risks:[],approvalQuestions:[],manualStepsSaved:1,nextStep:"Review."},
 instrumentationEvidence:{status:"flagsmith_sdk_call_found",eventName:"checkout_completed",sourceSha:sha,scannedFiles:1,failedFiles:[],eventLiteralFound:true,trackingCallFound:true,matches:[{file:"src/checkout.ts",line:20,api:"trackEvent",sdk:"@flagsmith/flagsmith",receiver:"flagsmith"}],experimentFeatureMatches:[{file:"src/checkout.ts",line:12,api:"getExperimentFlag",sdk:"@flagsmith/flagsmith",receiver:"flagsmith",featureName:"fp_checkout_copy"}],note:"Source match only."},
 createdAt:"2026-11-27T00:00:00.000Z",workflowRunUrl:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/12345"
};
const provisioning={run:{id:45912345678},artifact:{target:{projectId:55341},result:{feature:{id:305244,name:"fp_checkout"},metric:{id:589,eventName:"checkout_completed"},experiment:{id:596,name:"Checkout test",status:"created"}}}};
async function fixtureServer(reportData=report,provisioningData=provisioning,proposalData=null){
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  if(path==="/reports/latest.json"){res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(reportData));return;}
  if(path==="/data/latest-provisioning.json"){res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(provisioningData));return;}
  if(path==="/data/latest-proposal.json"){if(!proposalData){res.writeHead(404);res.end("not found");return;}res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(proposalData));return;}
  const file=path==="/"?"index.html":path.slice(1);
  try{const data=await readFile(resolve(root,file));const type=extname(file)===".js"?"text/javascript":extname(file)===".css"?"text/css":"text/html";res.writeHead(200,{"content-type":type});res.end(data);}catch{res.writeHead(404);res.end("not found");}
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const address=server.address();assert.ok(address&&typeof address==="object");
 return{server,url:"http://127.0.0.1:"+address.port+"/index.html"};
}
test("embedded iframe and store content keep their Y positions through the real SDK request lifecycle",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  for(const width of [1280,390]){
   let releaseFlagsmith;
   let notifyFlagsmithStarted;
   const flagsmithGate=new Promise(resolve=>{releaseFlagsmith=resolve;});
   const flagsmithStarted=new Promise(resolve=>{notifyFlagsmithStarted=resolve;});
   const page=await browser.newPage({viewport:{width,height:1000}});
   await page.addInitScript(()=>{
    localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({environmentKey:"test-client-side-environment-key",featureName:"fp_checkout",controlLabel:"Continue",eventName:"checkout_completed"}));
    window.__flagpilotLayoutShifts=[];
    window.flagsmith={
     async init(options){
      const response=await fetch("/__flagpilot_test__/flags",{cache:"no-store",headers:{"X-Environment-Key":options.environmentID}});
      if(!response.ok)throw new Error("Mock Flagsmith API request failed: "+response.status);
     },
     async identify(){},
     getExperimentFlag(){return{enabled:false,value:"control"};},
     trackEvent(){throw new Error("A disabled draft must not track an event.");},
     async flushEvents(){throw new Error("A disabled draft must not flush events.");}
    };
    if(typeof PerformanceObserver!=="undefined"&&PerformanceObserver.supportedEntryTypes?.includes("layout-shift")){
     window.__flagpilotLayoutObserver=new PerformanceObserver(list=>{for(const entry of list.getEntries())if(!entry.hadRecentInput)window.__flagpilotLayoutShifts.push(entry.value);});
     window.__flagpilotLayoutObserver.observe({type:"layout-shift"});
    }
   });
   await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
   let receivedEnvironmentKey=null;
   await page.route("**/__flagpilot_test__/flags",async route=>{receivedEnvironmentKey=route.request().headers()["x-environment-key"]||null;notifyFlagsmithStarted();await flagsmithGate;await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({flags:[]})});});
   await page.goto(url);
   await page.getByText(/Experiment #596/).waitFor();
   const iframe=page.locator("#live-demo-frame");
   await iframe.scrollIntoViewIfNeeded();
   const frame=page.frameLocator("#live-demo-frame");
   await frame.locator("#connection-badge").waitFor();
   await flagsmithStarted;
   await frame.locator("body").evaluate(body=>body.ownerDocument.fonts.ready);
   await page.evaluate(async()=>{
    await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.__flagpilotLayoutObserver?.disconnect();window.__flagpilotLayoutShifts=[];
    if(typeof PerformanceObserver!=="undefined"&&PerformanceObserver.supportedEntryTypes?.includes("layout-shift")){
     window.__flagpilotLayoutObserver=new PerformanceObserver(list=>{for(const entry of list.getEntries())if(!entry.hadRecentInput)window.__flagpilotLayoutShifts.push(entry.value);});
     window.__flagpilotLayoutObserver.observe({type:"layout-shift"});
    }
   });
   const selectors=[".layout",".product-card",".side-column",".identity-panel",".result-panel",".footnote","footer"];
   const measure=async()=>({
    iframeY:await iframe.evaluate(element=>Number((element.getBoundingClientRect().top+window.scrollY).toFixed(2))),
    child:await frame.locator("body").evaluate((body,selectors)=>{
     const result={};for(const selector of selectors){const element=body.querySelector(selector);if(!element)throw new Error("Missing layout target: "+selector);result[selector]=Number((element.getBoundingClientRect().top+body.ownerDocument.defaultView.scrollY).toFixed(2));}return result;
    },selectors)
   });
   const before=await measure();
   assert.equal(receivedEnvironmentKey,"test-client-side-environment-key","SDK request must carry the configured client-side Environment Key");
   releaseFlagsmith();
   await frame.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const after=await measure();
   const cls=await page.evaluate(()=>window.__flagpilotLayoutShifts.reduce((sum,value)=>sum+value,0));
   const deltas={iframeY:Number((after.iframeY-before.iframeY).toFixed(2)),...Object.fromEntries(selectors.map(selector=>[selector,Number((after.child[selector]-before.child[selector]).toFixed(2))]))};
   assert.ok(Object.values(deltas).every(delta=>Math.abs(delta)<=0.5),"SDK response moved demo layout at "+width+"px: "+JSON.stringify({before,after,deltas,cls}));
   assert.ok(cls<=0.001,"SDK response caused CLS "+cls+" at "+width+"px: "+JSON.stringify(await page.evaluate(()=>window.__flagpilotLayoutShifts)));
   await page.close();
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("embedded live demo iframe keeps a stable height at desktop, tablet and mobile widths",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  const errors=[];page.on("pageerror",error=>errors.push(error.message));
  const frame=page.locator("#live-demo-frame");
  for(const [width,expectedHeight] of [[1280,"1320px"],[768,"2050px"],[390,"2050px"]]){
   await page.setViewportSize({width,height:1000});
   await page.goto(url);
   await frame.waitFor();
   await frame.evaluate(element=>element.contentWindow.document.readyState);
   const before=await frame.evaluate(element=>getComputedStyle(element).height);
   assert.equal(before,expectedHeight,"iframe should use the fixed responsive height at "+width+"px");
   await page.evaluate(()=>{
    const iframe=document.querySelector("#live-demo-frame");
    window.dispatchEvent(new MessageEvent("message",{
     origin:window.location.origin,
     source:iframe.contentWindow,
     data:{type:"flagpilot-store-height",height:2900}
    }));
   });
   await page.waitForTimeout(40);
   assert.equal(await frame.evaluate(element=>element.style.height),"","child height messages must not mutate the parent iframe height");
   assert.equal(await frame.evaluate(element=>getComputedStyle(element).height),expectedHeight,"iframe height must remain stable after child layout changes");
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("Flagsmith response does not move the live demo vertically or create CLS",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  for(const width of [1280,390]){
   let releaseFlagsmith;
   let notifyFlagsmithStarted;
   const flagsmithGate=new Promise(resolve=>{releaseFlagsmith=resolve;});
   const flagsmithStarted=new Promise(resolve=>{notifyFlagsmithStarted=resolve;});
   const page=await browser.newPage({viewport:{width,height:1000}});
   await page.addInitScript(()=>{
    localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
     environmentKey:"test-client-side-environment-key",
     featureName:"fp_checkout",
     controlLabel:"Continue",
     eventName:"checkout_completed"
    }));
    window.__flagpilotLayoutShifts=[];
    window.flagsmith={
     async init(options){
      const response=await fetch("/__flagpilot_test__/flags",{cache:"no-store",headers:{"X-Environment-Key":options.environmentID}});
      if(!response.ok)throw new Error("Mock Flagsmith API request failed: "+response.status);
     },
     async identify(){},
     getExperimentFlag(){return{enabled:false,value:"control"};},
     trackEvent(){throw new Error("A disabled draft must not track an event.");},
     async flushEvents(){throw new Error("A disabled draft must not flush events.");}
    };
    if(typeof PerformanceObserver!=="undefined"&&PerformanceObserver.supportedEntryTypes?.includes("layout-shift")){
     window.__flagpilotLayoutObserver=new PerformanceObserver(list=>{
      for(const entry of list.getEntries()){
       if(!entry.hadRecentInput)window.__flagpilotLayoutShifts.push({
        value:entry.value,
        sources:(entry.sources||[]).map(source=>({
         previousY:source.previousRect?.y??null,
         currentY:source.currentRect?.y??null,
         node:source.node?.id||source.node?.className||source.node?.tagName||null
        }))
       });
      }
     });
     window.__flagpilotLayoutObserver.observe({type:"layout-shift"});
    }
   });
   await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
   let receivedEnvironmentKey=null;
   await page.route("**/__flagpilot_test__/flags",async route=>{
    receivedEnvironmentKey=route.request().headers()["x-environment-key"]||null;
    notifyFlagsmithStarted();
    await flagsmithGate;
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({flags:[]})});
   });
   await page.goto(new URL("store.html",url).href);
   await flagsmithStarted;
   await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.__flagpilotLayoutObserver?.disconnect();
    window.__flagpilotLayoutShifts=[];
    if(typeof PerformanceObserver!=="undefined"&&PerformanceObserver.supportedEntryTypes?.includes("layout-shift")){
     window.__flagpilotLayoutObserver=new PerformanceObserver(list=>{
      for(const entry of list.getEntries()){
       if(!entry.hadRecentInput)window.__flagpilotLayoutShifts.push({
        value:entry.value,
        sources:(entry.sources||[]).map(source=>({
         previousY:source.previousRect?.y??null,
         currentY:source.currentRect?.y??null,
         node:source.node?.id||source.node?.className||source.node?.tagName||null
        }))
       });
      }
     });
     window.__flagpilotLayoutObserver.observe({type:"layout-shift"});
    }
   });
   const selectors={
    layout:".layout",
    productCard:".product-card",
    sideColumn:".side-column",
    identityPanel:".identity-panel",
    resultPanel:".result-panel",
    footnote:".footnote",
    footer:"footer"
   };
   const measure=()=>page.evaluate(selectors=>{
    const result={};
    for(const [name,selector] of Object.entries(selectors)){
     const element=document.querySelector(selector);
     if(!element)throw new Error("Missing geometry target: "+selector);
     const rect=element.getBoundingClientRect();
     result[name]=Number((rect.top+window.scrollY).toFixed(2));
    }
    return result;
   },selectors);
   const before=await measure();
   assert.equal(receivedEnvironmentKey,"test-client-side-environment-key","the simulated Flagsmith API must receive the configured client-side Environment Key");
   releaseFlagsmith();
   await page.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const after=await measure();
   const cls=await page.evaluate(()=>window.__flagpilotLayoutShifts.reduce((total,entry)=>total+entry.value,0));
   const movements=Object.fromEntries(Object.keys(before).map(key=>[key,Number((after[key]-before[key]).toFixed(2))]));
   assert.ok(
    Object.values(movements).every(delta=>Math.abs(delta)<=0.5),
    "Flagsmith response moved demo elements vertically at viewport "+width+"px: "+JSON.stringify({before,after,movements,cls})
   );
   assert.ok(
    cls<=0.001,
    "Flagsmith response caused cumulative layout shift "+cls+" at viewport "+width+"px: "+JSON.stringify(await page.evaluate(()=>window.__flagpilotLayoutShifts))
   );
   await page.close();
  }
 }finally{releaseFlagsmithSafe();await browser.close();await new Promise(resolve=>server.close(resolve));}
 function releaseFlagsmithSafe(){
  // A pending route is released by its per-viewport page before it is closed.
 }
});
test("controlled store demo sends the exact provisioned synthetic conversion event only after enrollment",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
  });
  await page.goto(url);await page.getByText("Example checkout change").waitFor();
  assert.equal(await page.locator("#review-run-id").inputValue(),"12345");
  assert.equal(await page.locator("#review-run-id").isEditable(),false,"the review run ID must be supplied by the current report, not typed by the user");
  assert.equal(await page.locator("#report-verdict").innerText(),"Ready for promotion");
  assert.equal(await page.locator("#live-demo-frame").count(),1,"the real SDK demo should be embedded in the control plane");
  assert.equal(await page.locator('a[href="store.html"]').count(),0,"routine demo use must not navigate to a separate page");
  assert.equal(await page.locator("#promotion-confirm").count(),1);
  assert.equal(await page.locator("#delivery-verified").count(),0);
  await page.locator("#pr-url").fill("https://github.com/example/app/pull/12");
  await page.locator("#pr-form button").click();
  await page.getByText("Connect GitHub first. The PR review request has not been sent.").waitFor();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("dashboard submits a fully eligible authenticated promotion with explicit confirmations",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let dispatchBody=null;
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
  });
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"&&request.method()==="GET"){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({full_name:"Your-high-lord/flagpilot-flagsmith-agent"})});return;}
   if(path.endsWith("/actions/workflows/promote-pr-review.yml/dispatches")&&request.method()==="POST"){dispatchBody=request.postDataJSON();await route.fulfill({status:204,body:""});return;}
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);await page.getByText("Example checkout change").waitFor();
  assert.equal(await page.locator("#promote-form input[type=checkbox]").count(),1,"promotion UI must contain exactly one checkbox");
  assert.equal(await page.locator("#promotion-confirm").count(),1);
  assert.equal(await page.locator("#promote-form #delivery-verified, #promote-form #promote-confirm").count(),0,"legacy separate confirmation checkboxes must be absent");
  assert.match(await page.locator("#promote-form").innerText(),/reviewed the complete PR report and authorize FlagPilot to request a draft experiment/);
  assert.doesNotMatch(await page.locator("#promote-form").innerText(),/exact conversion event reached Flagsmith/);
  await page.getByRole("button",{name:"Connect GitHub"}).click();
  await page.locator("#token").fill("github_pat_test_only");
  await page.locator("#save-token").click();
  await page.locator("#promotion-confirm").check();
  await page.locator("#promote-form button").click();
  await page.getByText(/request submitted/i).waitFor();
  assert.equal(dispatchBody?.inputs?.review_run_id,"12345");
  assert.equal(dispatchBody?.inputs?.confirm_provision,"true");
  assert.equal(Object.hasOwn(dispatchBody?.inputs||{},"confirm_event_delivery"),false,"conversion delivery cannot be required before the experiment starts");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("dashboard blocks promotion when deterministic source evidence is missing",async()=>{
 const badReport=structuredClone(report);badReport.instrumentationEvidence.status="event_literal_only";
 const {server,url}=await fixtureServer(badReport);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let dispatchCount=0;
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","fake-token");
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
  });
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/dispatches"))dispatchCount++;
   await route.fulfill({status:204,body:""});
  });
  await page.goto(url);await page.getByText("Example checkout change").waitFor();
  assert.equal(await page.locator("#promotion-confirm").isDisabled(),true,"confirmation must be disabled for an ineligible review");
  assert.equal(await page.locator("#promote-form button").isDisabled(),true,"promotion submission must be disabled for an ineligible review");
  await page.locator("#promote-form").evaluate(form=>form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
  await page.getByText(/No workflow was submitted because this PR review is not eligible for promotion/).waitFor();
  assert.equal(dispatchCount,0,"an ineligible review must never dispatch the protected promotion workflow");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard blocks missing metric, incomplete AI evidence, and inapplicable implementation",async()=>{
 const badReport=structuredClone(report);const {server,url}=await fixtureServer(badReport);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let dispatchCount=0;
  await page.addInitScript(()=>{
    sessionStorage.setItem("flagpilot-gh-token","fake-token");
    sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
    sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
   });
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/dispatches"))dispatchCount++;
   await route.fulfill({status:204,body:""});
  });
  const cases=[
   ()=>{badReport.review.verdict="needs_engineering_work";},
   ()=>{badReport.review.metric.instrumentation="missing";},
   ()=>{badReport.review.instrumentationPlan.status="unclear";},
   ()=>{badReport.review.codeTargets=[];},
   ()=>{badReport.review.implementationPlan.status="not_applicable";},
   ()=>{badReport.instrumentationEvidence.eventName="different_event";},
   ()=>{badReport.instrumentationEvidence.experimentFeatureMatches=[];},
   ()=>{badReport.pullRequest.reportedChangedFileCount=2;},
   ()=>{badReport.pullRequest.draft=true;},
   ()=>{badReport.pullRequest.baseRef="feature/dropdown-menu";}
  ];
  for(const mutate of cases){
   mutate();await page.goto(url);
   await page.getByText("Example checkout change").waitFor();
   assert.equal(await page.locator("#promotion-confirm").isDisabled(),true,"ineligible report must disable confirmation");
   assert.equal(await page.locator("#promote-form button").isDisabled(),true,"ineligible report must disable promotion");
   await page.locator("#promote-form").evaluate(form=>form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
   await page.getByText(/No workflow was submitted because this PR review is not eligible for promotion/).waitFor();
  }
  assert.equal(dispatchCount,0);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("start request uses explicit provisioning run and experiment IDs instead of a hardcoded ID",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let dispatchBody=null;
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/actions/workflows/start-experiment.yml/dispatches")&&request.method()==="POST"){dispatchBody=request.postDataJSON();await route.fulfill({status:204,body:""});return;}
   if(path.endsWith("/actions/runs")){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[]})});return;}
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  const startFormCopy=await page.locator("#start-form").innerText();
  assert.match(startFormCopy,/Development client-side Environment Key/);
  assert.match(startFormCopy,/returns the expected feature value/);
  assert.match(startFormCopy,/verify experiment exposure and conversion delivery only after the workflow reports that the experiment is running/);
  assert.match(await page.locator("#start-form .start-warning").innerText(),/A draft cannot record experiment exposure or conversion events/);
  assert.doesNotMatch(startFormCopy,/tested SDK exposure and conversion-event delivery using a real test identity/);
  await page.waitForFunction(()=>document.querySelector("#provision-run-id")?.value==="45912345678"&&document.querySelector("#start-experiment-id")?.value==="596");
  await page.locator("#demo-verified").check();
  await page.locator("#start-form button").click();
  await page.waitForFunction(()=>document.querySelector("#start-notice")?.textContent.includes("Start request submitted"));
  assert.match(await page.locator("#start-notice").textContent(),/Start request submitted/);
  assert.equal(dispatchBody?.inputs?.provision_run_id,"45912345678");
  assert.equal(dispatchBody?.inputs?.experiment_id,"596");
  assert.equal(dispatchBody?.inputs?.demo_verified,"true");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard hides an older published report after a newer PR review is requested",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-27T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
  });
  await page.goto(url);
  await page.getByText(/A newer PR review was requested/).waitFor();
  assert.equal(await page.locator("#report-actions").isHidden(),true);
  assert.equal(await page.locator("#review-run-id").inputValue(),"");
  assert.equal(await page.getByText("Example checkout change").count(),0);
  assert.equal(await page.locator("#promote-form").count(),1);
  assert.equal(await page.locator("#promotion-confirm").count(),1);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("integration status cards never overlap copy or overflow at desktop, tablet and mobile widths",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  for(const width of [390,768,1024,1280,1600,1920]){
   await page.setViewportSize({width,height:1000});
   await page.goto(url);
   await page.locator(".status-card").first().waitFor();
   const metrics=await page.locator(".status-card").evaluateAll(cards=>cards.map(card=>{
    const content=card.children[1],badge=card.querySelector(".pill");
    const cardRect=card.getBoundingClientRect();
    const contentRect=content.getBoundingClientRect();
    const badgeRect=badge.getBoundingClientRect();
    return {
     cardWidth:card.clientWidth,scrollWidth:card.scrollWidth,
     badgeLeft:badgeRect.left,cardLeft:cardRect.left,
     badgeRight:badgeRect.right,cardRight:cardRect.right,
     badgeTop:badgeRect.top,contentBottom:contentRect.bottom,
     badgeScrollWidth:badge.scrollWidth,badgeClientWidth:badge.clientWidth
    };
   }));
   assert.equal(metrics.length,4,"all four integration cards should render");
   for(const metric of metrics){
    assert.ok(metric.badgeTop>=metric.contentBottom-1,"status badge overlaps card copy at viewport "+width+"px");
    assert.ok(metric.badgeLeft>=metric.cardLeft-0.5,"status badge escapes left card edge at viewport "+width+"px");
    assert.ok(metric.badgeRight<=metric.cardRight+0.5,"status badge escapes right card edge at viewport "+width+"px");
    assert.ok(metric.scrollWidth<=metric.cardWidth,"integration card has horizontal overflow at viewport "+width+"px");
    assert.ok(metric.badgeScrollWidth<=metric.badgeClientWidth,"status label text is clipped at viewport "+width+"px");
   }
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("SDK connect button shows busy, success and recheck states for a disabled draft feature",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   let releaseInit;
   window.__sdkInitGate=new Promise(resolve=>{releaseInit=resolve;});
   window.__releaseSdkInit=releaseInit;
   window.__sdkInitStarted=false;
   window.__sdkIdentities=0;
   window.__sdkFlagsRequests=0;
   window.__flagpilotRefreshIntervals=0;
   const nativeSetInterval=window.setInterval.bind(window);
   window.setInterval=(callback,delay,...args)=>{
    if(String(callback).includes("refreshIfNeeded"))window.__flagpilotRefreshIntervals++;
    return nativeSetInterval(callback,delay,...args);
   };
   window.flagsmith={
    async init(){window.__sdkInitStarted=true;await window.__sdkInitGate;},
    async identify(){window.__sdkIdentities++;},
    async getFlags(){window.__sdkFlagsRequests++;},
    getExperimentFlag(){return{enabled:false,value:"control"};},
    trackEvent(){throw new Error("A draft must not send conversions.");},
    async flushEvents(){throw new Error("A draft must not flush conversions.");}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  const button=page.locator("#connect-form button[type=submit]");
  assert.equal(await button.innerText(),"Connect & load variation");
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await button.click();
  await page.waitForFunction(()=>window.__sdkInitStarted===true);
  assert.equal(await button.innerText(),"Connecting to Flagsmith…");
  assert.equal(await button.isDisabled(),true);
  assert.match(await page.locator("#connection-feedback").innerText(),/Connecting to the FlagPilot Development environment/);
  await page.evaluate(()=>window.__releaseSdkInit());
  await page.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector("#connect-form button[type=submit]")?.textContent==="Recheck Flagsmith");
  assert.equal(await button.isDisabled(),false);
  assert.match(await page.locator("#connection-feedback").innerText(),/feature is disabled and no active experiment metadata was returned/);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.equal(await page.locator("#new-visitor").isDisabled(),true);
  await button.scrollIntoViewIfNeeded();
  const hitTarget=await button.evaluate(element=>{
   const rect=element.getBoundingClientRect();
   const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
   return{receivesPointer:hit===element||element.contains(hit),pointerEvents:getComputedStyle(element).pointerEvents};
  });
  assert.equal(hitTarget.receivesPointer,true,"no overlay may cover the Recheck Flagsmith button");
  assert.equal(hitTarget.pointerEvents,"auto");
  await button.click();
  await page.waitForFunction(()=>document.querySelector("#connect-form button[type=submit]")?.textContent==="Recheck Flagsmith");
  assert.equal(await page.evaluate(()=>window.__sdkIdentities),1,"rechecking the same identity must not re-identify it");
  assert.equal(await page.evaluate(()=>window.__sdkFlagsRequests),1,"rechecking must issue exactly one fresh Flagsmith getFlags request");
  assert.match(await page.locator("#connection-checked-at").innerText(),/^Last checked · /);
  assert.equal(await page.evaluate(()=>window.__flagpilotRefreshIntervals),0,"the store must not register an idle recheck interval");
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.__sdkFlagsRequests),1,"window focus must not trigger another background request");
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("Recheck Flagsmith button remains the topmost clickable target on mobile",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:900}});
  await page.addInitScript(()=>localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
   environmentKey:"public-development-sdk-key",
   featureName:"fp_checkout",
   controlLabel:"Continue",
   eventName:"checkout_completed"
  })));
  await page.addInitScript(()=>{
   window.flagsmith={
    async init(){},
    async identify(){},
    async getFlags(){},
    getExperimentFlag(){return{enabled:false,value:"control"};},
    trackEvent(){throw new Error("Disabled drafts must not track conversions.");},
    async flushEvents(){throw new Error("Disabled drafts must not flush conversions.");}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(url.replace(/index\.html$/,"store.html"));
  await page.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
  const button=page.locator("#connect-button");
  await button.scrollIntoViewIfNeeded();
  const hit=await button.evaluate(element=>{
   const rect=element.getBoundingClientRect();
   const top=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
   const style=getComputedStyle(element);
   return{receivesPointer:top===element||element.contains(top),pointerEvents:style.pointerEvents,display:style.display,visibility:style.visibility,disabled:element.disabled};
  });
  assert.deepEqual(hit,{receivesPointer:true,pointerEvents:"auto",display:"block",visibility:"visible",disabled:false});
  await button.click();
  await page.getByText("Last checked ·",{exact:false}).waitFor();
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("SDK connect button exposes errors and returns to a retryable state",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.flagsmith={async init(){throw new Error("simulated Development key rejection");},async identify(){},getExperimentFlag(){return null;}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  const button=page.locator("#connect-form button[type=submit]");
  await button.click();
  await page.getByText("ERROR",{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector("#connect-form button[type=submit]")?.textContent==="Retry connection");
  assert.equal(await button.isDisabled(),false);
  assert.equal(await page.locator("#connection-feedback-message").innerText(),"Connection failed. See the error details below.");
  assert.match(await page.locator("#connection-error").innerText(),/simulated Development key rejection/);
  assert.equal(await page.getByText(/simulated Development key rejection/).count(),1,"the detailed error must appear only once");
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("controlled store demo sends the exact provisioned synthetic conversion event only after enrollment",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.__flagpilotSdkCalls=[];
   window.flagsmith={
    async init(options){window.__flagpilotSdkCalls.push(["init",options.enableEvents]);},
    async identify(identity){window.__flagpilotSdkCalls.push(["identify",identity]);},
    getExperimentFlag(name){window.__flagpilotSdkCalls.push(["getExperimentFlag",name]);return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},
    trackEvent(name,options){window.__flagpilotSdkCalls.push(["trackEvent",name,options]);},
    async flushEvents(){window.__flagpilotSdkCalls.push(["flushEvents"]);}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  assert.equal(await page.locator("#event-name").inputValue(),"checkout_completed");
  assert.equal(await page.locator("#event-name").isEditable(),false);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#connection-badge").innerText(),"ENROLLED");
  await page.locator("#conversion-button").click();
  await page.getByText("One synthetic conversion attempt 'checkout_completed' was flushed").waitFor();
  const calls=await page.evaluate(()=>window.__flagpilotSdkCalls);
  assert.deepEqual(calls.find(call=>call[0]==="trackEvent"),["trackEvent","checkout_completed",{metadata:{source:"flagpilot_demo",synthetic:true}}]);
  assert.ok(calls.some(call=>call[0]==="flushEvents"));
  assert.equal(calls.filter(call=>call[0]==="trackEvent").length,1);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("controlled store demo permits only one conversion attempt per enrolled identity",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.__trackCount=0;window.__flushCount=0;window.flagsmith={async init(){},async identify(){},async getFlags(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},trackEvent(){window.__trackCount++;},async flushEvents(){window.__flushCount++;}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);await page.locator("#environment-key").fill("public-development-sdk-key");await page.locator("#connect-form button[type=submit]").click();
  await page.locator("#conversion-button").waitFor();await page.locator("#conversion-button").click();await page.locator("#conversion-button").evaluate(button=>button.dispatchEvent(new MouseEvent("click",{bubbles:true})));await page.waitForTimeout(30);
  assert.equal(await page.evaluate(()=>window.__trackCount),1);assert.equal(await page.evaluate(()=>window.__flushCount),1);assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  await page.locator("#new-visitor").click();await page.waitForFunction(()=>document.querySelector("#conversion-button")&&!document.querySelector("#conversion-button").disabled);await page.locator("#conversion-button").click();await page.waitForTimeout(30);
  assert.equal(await page.evaluate(()=>window.__trackCount),2,"a new synthetic identity gets one new attempt");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("conversion reservation survives a page reload for the same persisted identity",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.flagsmith={async init(){},async identify(){},async getFlags(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},
    trackEvent(){localStorage.setItem("__fp_reload_tracks",String(Number(localStorage.getItem("__fp_reload_tracks")||"0")+1));},
    async flushEvents(){localStorage.setItem("__fp_reload_flushes",String(Number(localStorage.getItem("__fp_reload_flushes")||"0")+1));}};
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  const identityBefore=await page.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1"));
  assert.ok(identityBefore,"the first generated visitor identity must be persisted immediately");
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  await page.locator("#conversion-button").click();
  await page.getByText(/One synthetic conversion attempt/).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem("__fp_reload_tracks")),"1");
  await page.reload();
  assert.equal(await page.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1")),identityBefore,"reload must retain the same identity");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#conversion-button").isDisabled(),true,"the existing reservation must disable conversion after reconnect");
  await page.locator("#conversion-button").evaluate(button=>button.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  assert.equal(await page.evaluate(()=>localStorage.getItem("__fp_reload_tracks")),"1","a reload must not allow a second event for the same identity");
  assert.equal(await page.evaluate(()=>localStorage.getItem("__fp_reload_flushes")),"1");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("uncertain SDK flush remains reserved after reload and is not retried",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.flagsmith={async init(){},async identify(){},async getFlags(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},
    trackEvent(){localStorage.setItem("__fp_uncertain_tracks",String(Number(localStorage.getItem("__fp_uncertain_tracks")||"0")+1));},
    async flushEvents(){throw new Error("simulated network timeout after SDK queueing");}};
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  await page.locator("#conversion-button").click();
  await page.getByText(/Delivery uncertain · do not retry/).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem("__fp_uncertain_tracks")),"1");
  await page.reload();
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#conversion-button").isDisabled(),true,"uncertain flush must not clear the durable reservation");
  await page.locator("#conversion-button").evaluate(button=>button.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  assert.equal(await page.evaluate(()=>localStorage.getItem("__fp_uncertain_tracks")),"1","uncertain delivery must not be retried for the same identity");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("IndexedDB reservation prevents duplicate conversion attempts across two tabs and permits a new identity",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});const context=await browser.newContext();
 const sdkCalls=[];
 try{
  await context.exposeBinding("__recordFlagpilotSdkCall",(_source,call)=>{sdkCalls.push(call);});
  await context.addInitScript(()=>{
   window.flagsmith={
    async init(){},
    async identify(identity){window.__flagpilotIdentity=identity;},
    async getFlags(){},
    getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},
    trackEvent(name){return window.__recordFlagpilotSdkCall({kind:"trackEvent",name,identity:window.__flagpilotIdentity});},
    flushEvents(){return window.__recordFlagpilotSdkCall({kind:"flushEvents",identity:window.__flagpilotIdentity});}
   };
  });
  await context.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  const first=await context.newPage(),second=await context.newPage();
  await first.goto(new URL("store.html",url).href);
  let identity=await first.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1"));
  assert.ok(identity,"the first visitor must be persisted on initial load");
  await second.goto(new URL("store.html",url).href);
  assert.equal(await second.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1")),identity,"both tabs must share the same persisted identity");
  for(const page of [first,second]){
   await page.locator("#environment-key").fill("public-development-sdk-key");
   await page.locator("#connect-form button[type=submit]").click();
   await page.getByText("ENROLLED",{exact:true}).waitFor();
  }
  const waitForTerminal=page=>page.waitForFunction(()=>{
   const value=document.querySelector("#result-event")?.textContent;
   return value==="SDK flush completed"||value==="Already attempted for this identity"||
     value==="Persistent safety reservation failed"||value==="Delivery uncertain · do not retry";
  });
  for(let round=0;round<5;round++){
   if(round>0){
    const previousIdentity=identity;
    await first.locator("#new-visitor").click();
    await first.waitForFunction(previous=>document.querySelector("#identity-value")?.textContent!==previous&&
      document.querySelector("#connection-badge")?.textContent==="ENROLLED",previousIdentity);
    identity=await first.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1"));
    await second.reload();
    await second.locator("#connect-form button[type=submit]").click();
    await second.getByText("ENROLLED",{exact:true}).waitFor();
    assert.equal(await second.evaluate(()=>localStorage.getItem("flagpilot-demo-identity-v1")),identity);
   }
   const before=sdkCalls.length;
   await Promise.all([first.locator("#conversion-button").click(),second.locator("#conversion-button").click()]);
   await Promise.all([waitForTerminal(first),waitForTerminal(second)]);
   const records=sdkCalls.slice(before);
   const tracked=records.filter(call=>call.kind==="trackEvent");
   const flushed=records.filter(call=>call.kind==="flushEvents");
   assert.equal(tracked.length,1,`round ${round+1}: exactly one SDK conversion may be sent for the shared identity`);
   assert.equal(flushed.length,1,`round ${round+1}: exactly one SDK flush must follow the conversion`);
   assert.equal(tracked[0].name,"checkout_completed");
   assert.equal(tracked[0].identity,identity);
   assert.equal(flushed[0].identity,identity);
  }
  assert.equal(sdkCalls.filter(call=>call.kind==="trackEvent").length,5,"five new identities must result in five SDK conversion calls total");
  assert.equal(new Set(sdkCalls.filter(call=>call.kind==="trackEvent").map(call=>call.identity)).size,5,"each SDK conversion must use a distinct identity");
 }finally{await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("controlled store demo never sends a conversion for an identity outside the experiment",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.__flagpilotSdkCalls=[];
   window.flagsmith={async init(){},async identify(){},getExperimentFlag(){return{enabled:true,value:"Start free trial",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:false}};},trackEvent(name){window.__flagpilotSdkCalls.push(name);},async flushEvents(){}};
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.locator("#connection-badge").waitFor();
  assert.equal(await page.locator("#connection-badge").innerText(),"CONNECTED · NOT ENROLLED");
  assert.match(await page.locator("#result-exposure").innerText(),/Not enrolled · FlagPilot signup button test \(#596\)/);
  assert.match(await page.locator("#conversion-status").innerText(),/Generate a new demo visitor/);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>window.__flagpilotSdkCalls),[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("legacy saved event names cannot override the latest provisioned metric event",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
    environmentKey:"public-development-sdk-key",
    featureName:"fp_signup_button_label_8d4d6f",
    controlLabel:"Start free trial",
    eventName:"demo_signup_completed"
   }));
   window.__flagpilotSdkCalls=[];
   window.flagsmith={
    async init(){},
    async identify(){},
     async getFlags(){},
    getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};},
    trackEvent(name,options){window.__flagpilotSdkCalls.push([name,options]);},
    async flushEvents(){}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  assert.equal(await page.locator("#event-name").inputValue(),"checkout_completed","the active metric event must come from latest provisioning, not stale local storage");
  assert.equal(await page.locator("#event-name").isEditable(),false);
  assert.equal(await page.locator("#feature-name").inputValue(),"fp_checkout","the feature must match the latest provisioning artifact");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#connection-badge").innerText(),"ENROLLED");
  const savedConfig=await page.evaluate(()=>JSON.parse(localStorage.getItem("flagpilot-demo-config-v1")));
  assert.equal(savedConfig.eventName,"checkout_completed","connecting must persist the exact provisioned event name");
  await page.locator("#conversion-button").click();
  await page.getByText("One synthetic conversion attempt 'checkout_completed' was flushed").waitFor();
  const tracked=await page.evaluate(()=>window.__flagpilotSdkCalls);
  assert.deepEqual(tracked,[["checkout_completed",{metadata:{source:"flagpilot_demo",synthetic:true}}]],"the exact event shown in the UI must be the event actually tracked");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("rejects hidden Unicode in the Environment Key before calling the Flagsmith SDK",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.__initCalls=0;window.flagsmith={async init(){window.__initCalls++;},async identify(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-sdk-key-"+String.fromCharCode(0x200B)+"-hidden");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText(/Environment Key contains whitespace, hidden characters or non-ASCII text/).waitFor();
  assert.equal(await page.evaluate(()=>window.__initCalls),0,"invalid key must be rejected before an HTTP header is set");
  assert.equal(await page.locator("#connection-badge").innerText(),"ERROR");
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("passes a clean printable-ASCII client key unchanged to Flagsmith",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.__initOptions=null;window.flagsmith={async init(options){window.__initOptions=options;},async identify(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"FlagPilot signup button test",inExperiment:true}};}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  const validKey="client-side-KEY_1234567890-._~+/=";
  await page.locator("#environment-key").fill(validKey);
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  const options=await page.evaluate(()=>({environmentID:window.__initOptions.environmentID,enableEvents:window.__initOptions.enableEvents,onErrorType:typeof window.__initOptions.onError}));
  assert.deepEqual(options,{environmentID:validKey,enableEvents:true,onErrorType:"function"});
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("surfaces Flagsmith SDK onError diagnostics in the connection panel",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.flagsmith={async init(options){options.onError(new Error("Flagsmith API rejected the Environment Key (HTTP 401)."));throw new Error("Flagsmith API rejected the Environment Key (HTTP 401).");},async identify(){},getExperimentFlag(){return null;}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("client-side-KEY_1234567890");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText(/Flagsmith API rejected the Environment Key/).waitFor();
  assert.equal(await page.locator("#connection-badge").innerText(),"ERROR");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("reports a disabled draft feature as a successful SDK lookup without enabling conversion",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.__flagpilotSdkCalls=[];
   window.flagsmith={
    async init(options){window.__flagpilotSdkCalls.push(["init",options.enableEvents]);},
    async identify(identity){window.__flagpilotSdkCalls.push(["identify",identity]);},
    getExperimentFlag(name){window.__flagpilotSdkCalls.push(["getExperimentFlag",name]);return{enabled:false,value:"control"};},
    trackEvent(name){window.__flagpilotSdkCalls.push(["trackEvent",name]);},
    async flushEvents(){window.__flagpilotSdkCalls.push(["flushEvents"]);}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#result-feature").innerText(),"fp_checkout");
  assert.equal(await page.locator("#result-value").innerText(),"control");
  assert.equal(await page.locator("#result-exposure").innerText(),"Feature disabled · no exposure");
  assert.equal(await page.locator("#result-event").innerText(),"Blocked · feature disabled; no conversion sent");
  assert.match(await page.locator("#conversion-status").innerText(),/provided no active experiment assignment/);
  assert.match(await page.locator("#conversion-status").innerText(),/no exposure or conversion was recorded/i);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.equal(await page.locator("#new-visitor").isDisabled(),true);
  await page.locator("#conversion-button").evaluate(button=>button.dispatchEvent(new MouseEvent("click",{bubbles:true})));
  const calls=await page.evaluate(()=>window.__flagpilotSdkCalls);
  assert.ok(calls.some(call=>call[0]==="getExperimentFlag"&&call[1]==="fp_checkout"));
  assert.equal(calls.filter(call=>call[0]==="trackEvent").length,0);
  assert.equal(calls.filter(call=>call[0]==="flushEvents").length,0);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("keeps a missing feature distinct from an existing but disabled draft feature",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.flagsmith={async init(){},async identify(){},getExperimentFlag(){return null;}};});
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.getByText(/Flagsmith did not return feature 'fp_checkout'/).waitFor();
  assert.equal(await page.locator("#connection-feedback-message").innerText(),"Connection failed. See the error details below.");
  assert.match(await page.locator("#connection-error").innerText(),/Flagsmith did not return feature 'fp_checkout'/);
  assert.equal(await page.locator("#connection-badge").innerText(),"ERROR");
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("distinguishes an enabled feature with no active experiment metadata from an unenrolled identity",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   window.flagsmith={async init(){},async identify(){},getExperimentFlag(){return{enabled:true,value:"control"};},trackEvent(){throw new Error("must not track without enrolment");},async flushEvents(){}};
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.locator("#environment-key").fill("public-development-sdk-key");
  await page.locator("#connect-form button[type=submit]").click();
  await page.locator("#connection-badge").waitFor();
  assert.equal(await page.locator("#connection-badge").innerText(),"NO ACTIVE EXPERIMENT");
  assert.equal(await page.locator("#result-exposure").innerText(),"No experiment metadata returned");
  assert.match(await page.locator("#conversion-status").innerText(),/may not be running in this environment/);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.equal(await page.locator("#new-visitor").isDisabled(),true,"new visitor cannot fix a missing or draft experiment");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
test("fails closed for malformed experiment metadata even when inExperiment is true",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const invalidExperiments=[
   {inExperiment:true},
   {id:0,name:"Zero ID experiment",inExperiment:true},
   {id:"596",name:"String ID experiment",inExperiment:true},
   {id:596,name:"   ",inExperiment:true}
  ];
  for(const experiment of invalidExperiments){
   const page=await browser.newPage();
   await page.addInitScript(({experiment})=>{
    window.flagsmith={async init(){},async identify(){},getExperimentFlag(){return{enabled:true,value:"Try it free",experiment};},trackEvent(){throw new Error("must not track without valid experiment metadata");},async flushEvents(){}};
   },{experiment});
   await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
   await page.goto(new URL("store.html",url).href);
   await page.locator("#environment-key").fill("public-development-sdk-key");
   await page.locator("#connect-form button[type=submit]").click();
   await page.locator("#connection-badge").waitFor();
   assert.equal(await page.locator("#connection-badge").innerText(),"NO ACTIVE EXPERIMENT");
   assert.equal(await page.locator("#conversion-button").isDisabled(),true);
   await page.close();
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard displays and submits a real protected Environment approval in FlagPilot",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let approvalBody=null,approvalRecorded=false;
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"&&request.method()==="GET"){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{id:12345,run_number:77,name:"FlagPilot · Promote approved PR review to experiment",path:".github/workflows/promote-pr-review.yml",head_branch:"main",status:"in_progress",conclusion:null,created_at:"2026-11-27T01:00:00Z"}]})});return;}
   if(path.endsWith("/actions/runs/12345/pending_deployments")&&request.method()==="GET"){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(approvalRecorded?[]:[{environment:{id:777,name:"flagsmith-create"},current_user_can_approve:true}])});return;}
   if(path.endsWith("/actions/runs/12345/jobs")&&request.method()==="GET"){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{name:"Create Flagsmith draft after human approval",status:"waiting",steps:[]}]})});return;}
   if(path.endsWith("/actions/runs/12345/pending_deployments")&&request.method()==="POST"){approvalBody=request.postDataJSON();approvalRecorded=true;await route.fulfill({status:200,contentType:"application/json",body:"[]"});return;}
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByRole("button",{name:"Approve flagsmith-create"}).waitFor();
  await page.getByRole("button",{name:"Approve flagsmith-create"}).click();
  await page.waitForTimeout(100);
  assert.deepEqual(approvalBody,{environment_ids:[777],state:"approved",comment:"Approved in FlagPilot after reviewing the experiment proposal and target configuration."});
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("embedded SDK demo loads the latest provisioned feature and rechecks enrolment when the page resumes",async()=>{
 const demoProvisioning={run:{id:45912345679,publishedAt:"2026-11-28T12:00:00.000Z"},artifact:{target:{projectId:55341},proposal:{controlLabel:"Start free trial"},result:{feature:{id:305999,name:"fp_signup_button_label_live"},metric:{id:1763,name:"FP Signup",eventName:"demo_signup_completed"},experiment:{id:1716,name:"FlagPilot signup wording test"}},createdAt:"2026-11-28T11:59:00.000Z"}};
 const {server,url}=await fixtureServer(report,demoProvisioning);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({environmentKey:"public-development-sdk-key",featureName:"fp_old_stale_feature",controlLabel:"Start free trial",eventName:"stale_event"}));
   window.__flagpilotActive=false;window.__flagpilotIdentifyCalls=0;window.__flagpilotFlagsCalls=0;
   window.flagsmith={
    async init(){},
    async identify(){window.__flagpilotIdentifyCalls++;},
    async getFlags(){window.__flagpilotFlagsCalls++;},
    getExperimentFlag(name){
     if(name!=="fp_signup_button_label_live")throw new Error("stale feature name was used");
     return{enabled:true,value:window.__flagpilotActive?"Try it free":"control",...(window.__flagpilotActive?{experiment:{id:1716,name:"FlagPilot signup wording test",inExperiment:true}}:{})};
    },
    trackEvent(){},async flushEvents(){}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.getByText("NO ACTIVE EXPERIMENT",{exact:true}).waitFor();
  assert.equal(await page.locator("#feature-name").inputValue(),"fp_signup_button_label_live");
  assert.equal(await page.locator("#event-name").inputValue(),"demo_signup_completed");
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  await page.evaluate(()=>{window.__flagpilotActive=true;document.dispatchEvent(new Event("visibilitychange"));});
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#conversion-button").isDisabled(),false);
  assert.equal(await page.locator("#conversion-button").innerText(),"Try it free");
  assert.equal(await page.evaluate(()=>window.__flagpilotIdentifyCalls),1,"resume should retain the same visitor identity");
   assert.equal(await page.evaluate(()=>window.__flagpilotFlagsCalls),1,"resume should fetch flags exactly once");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("a completed experiment start suppresses approval and blocks a duplicate waiting start request",async()=>{
 const provisionedAt="2026-11-28T14:23:04.000Z";
 const provisioningData={run:{id:46154381541,publishedAt:provisionedAt},artifact:{target:{projectId:55341},createdAt:provisionedAt,proposal:{controlLabel:"Start free trial"},result:{feature:{id:308220,name:"fp_signup_button_label_2f6d0eaad3",url:"https://app.flagsmith.com/project/55341/environment/demo/features/308220"},treatment:{id:38667,key:"try_it_free",value:"Try it free",allocation:50},metric:{id:1763,name:"FP Completed Demo Signups 2f6d0eaad3",eventName:"demo_signup_completed"},experiment:{id:1716,name:"FlagPilot signup wording test",status:"created",url:"https://app.flagsmith.com/project/55341/environment/demo/experiments/1716"}}}};
 const {server,url}=await fixtureServer(report,provisioningData);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();let dispatchCount=0;
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"&&request.method()==="GET"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:46160123466,run_number:1,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot start · provision-46154381541 · experiment-1716",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-28T15:29:28Z"},
     {id:46160626993,run_number:2,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot start · provision-46154381541 · experiment-1716",head_branch:"main",status:"waiting",conclusion:null,created_at:"2026-11-28T15:35:01Z"}
    ]})});return;
   }
   if(path.endsWith("/actions/runs/46160626993/pending_deployments")&&request.method()==="GET"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{environment:{id:28610231976,name:"flagsmith-start"},current_user_can_approve:true}])});return;
   }
   if(path.endsWith("/actions/runs/46160626993/jobs")&&request.method()==="GET"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{name:"Start the verified experiment after second human approval",status:"waiting",steps:[]}]})});return;
   }
   if(path.endsWith("/actions/workflows/start-experiment.yml/dispatches")&&request.method()==="POST"){dispatchCount++;await route.fulfill({status:204,body:""});return;}
   await route.fulfill({status:404,contentType:"application/json",body:"{\"message\":\"not found\"}"});
  });
  await page.goto(url);
  await page.getByText("Duplicate start request",{exact:true}).waitFor();
  assert.match(await page.locator("#start-notice").innerText(),/successfully started by Run #1/);
  assert.equal(await page.locator("#start-form button[type=submit]").isDisabled(),true);
  assert.equal(await page.getByRole("button",{name:"Approve flagsmith-start"}).count(),0,"the duplicate waiting run must not expose an approval button");
  assert.equal(dispatchCount,0,"dashboard refresh must not dispatch another start request");
  assert.match(await page.locator("#latest-resource-links").innerText(),/fp_signup_button_label_2f6d0eaad3/);
  assert.match(await page.locator("#latest-resource-links").innerText(),/1716/);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("a fresh FlagPilot session never shows an older previously published PR link",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.goto(url);
  await page.getByText(/Paste a pull request URL and click Analyse this PR/).waitFor();
  assert.equal(await page.locator("#report-actions").isHidden(),true);
  assert.equal(await page.locator("#review-run-id").inputValue(),"");
  assert.equal(await page.getByText("Example checkout change").count(),0);
  assert.equal(await page.locator("#report-content a").count(),0);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("report readiness badge does not say ready when instrumentation is missing",async()=>{
 const badReport=structuredClone(report);
 badReport.review.metric.instrumentation="missing";
 badReport.review.instrumentationPlan.status="missing";
 badReport.instrumentationEvidence.status="not_found";
 const {server,url}=await fixtureServer(badReport,provisioning);
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
  });
  await page.goto(url);
  await page.getByText("Example checkout change").waitFor();
  assert.equal(await page.locator("#report-verdict").innerText(),"Opportunity · instrumentation required");
  assert.notEqual(await page.locator("#report-verdict").getAttribute("class"),"pill green");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("start approval is blocked when the published provisioning evidence is missing",async()=>{
 const {server,url}=await fixtureServer(report,{});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({full_name:"Your-high-lord/flagpilot-flagsmith-agent"})});return;
   }
   if(path.endsWith("/actions/runs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:101,run_number:1,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot · Start verified experiment (second approval)",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-28T15:29:28Z"},
     {id:102,run_number:2,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot · Start verified experiment (second approval)",head_branch:"main",status:"waiting",conclusion:null,created_at:"2026-11-28T15:35:01Z"}
    ]})});return;
   }
   if(path.endsWith("/pending_deployments")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{environment:{id:99,name:"flagsmith-start"},current_user_can_approve:true}])});return;
   }
   if(path.endsWith("/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[]})});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.locator(".duplicate-warning").waitFor();
  assert.match(await page.locator(".duplicate-warning").innerText(),/provisioning evidence unavailable/i);
  assert.equal(await page.locator("[data-approve-run='102']").count(),0);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("a second start approval is blocked when an earlier start for the current provisioning has succeeded",async()=>{
 const currentProvisioning=structuredClone(provisioning);
 currentProvisioning.artifact.createdAt="2026-11-28T15:20:00Z";
 const {server,url}=await fixtureServer(report,currentProvisioning);
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({full_name:"Your-high-lord/flagpilot-flagsmith-agent"})});return;
   }
   if(path.endsWith("/actions/runs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:101,run_number:1,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot start · provision-45912345678 · experiment-596",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-28T15:29:28Z"},
     {id:102,run_number:2,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot start · provision-45912345678 · experiment-596",head_branch:"main",status:"waiting",conclusion:null,created_at:"2026-11-28T15:35:01Z"}
    ]})});return;
   }
   if(path.endsWith("/pending_deployments")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{environment:{id:99,name:"flagsmith-start"},current_user_can_approve:true}])});return;
   }
   if(path.endsWith("/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[]})});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByText("Duplicate start request").waitFor();
  assert.equal(await page.locator("[data-approve-run='102']").count(),0);
  assert.match(await page.locator(".duplicate-warning").innerText(),/Do not approve this second request/i);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("warehouse diagnostic returns to the embedded live store, not the control-plane dashboard",async()=>{
 const {server,url}=await fixtureServer();
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.goto(new URL("warehouse-check.html",url).href);
  assert.equal(await page.locator(".brand").getAttribute("href"),"store.html");
  assert.equal(await page.locator("footer a").innerText(),"Back to demo");
  assert.equal(await page.locator("footer a").getAttribute("href"),"store.html");

  await page.locator("footer a").click();
  await page.waitForURL("**/store.html");
  await page.locator("#conversion-button").waitFor();
  assert.equal(await page.locator("#live-demo-frame").count(),0,"returning inside the SDK frame must not nest the control plane");
  assert.equal(await page.locator(".sidebar").count(),0,"the control-plane navigation must not be rendered inside the demo frame");

  await page.goto(new URL("warehouse-check.html",url).href);
  await page.locator(".brand").click();
  await page.waitForURL("**/store.html");
  await page.locator("#conversion-button").waitFor();
  assert.equal(await page.locator("#live-demo-frame").count(),0);
  assert.equal(await page.locator(".sidebar").count(),0);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("dashboard reports the exact failed PR run and failed step instead of leaving a submitted status",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","fake-token");
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
   sessionStorage.setItem("flagpilot-review-request-id","request-123");
  });
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46178844996,run_number:10,path:".github/workflows/review-pull-request.yml",
     display_title:"FlagPilot PR review · request-123",head_branch:"main",status:"completed",conclusion:"failure",
     created_at:"2026-11-29T00:00:00Z",html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46178844996"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46178844996/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"AI code review and experiment design",conclusion:"failure",
     steps:[{name:"Analyse PR diff with Gemini",conclusion:"failure"}]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByText(/PR review Run #10 failed/).waitFor();
  const notice=await page.locator("#pr-notice").innerText();
  assert.match(notice,/Analyse PR diff with Gemini/);
  assert.match(notice,/PUBLIC_GITHUB_TOKEN/);
  assert.match(notice,/actions\/runs\/46178844996/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard hides a report whose request ID does not match the latest submitted PR review",async()=>{
 const oldReport=structuredClone(report);oldReport.requestId="previous-request";
 const {server,url}=await fixtureServer(oldReport);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
   sessionStorage.setItem("flagpilot-review-request-id","current-request");
  });
  await page.goto(url);
  await page.getByText(/A newer PR review was requested/).waitFor();
  assert.equal(await page.locator("#report-actions").isHidden(),true);
  assert.equal(await page.locator("#review-run-id").inputValue(),"");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("dashboard displays the failure from the matching experiment planning run",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","fake-token");
   sessionStorage.setItem("flagpilot-plan-request-id","plan-request-456");
  });
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46180000001,run_number:24,path:".github/workflows/plan-and-create.yml",
     display_title:"FlagPilot experiment request · plan-request-456",head_branch:"main",
     status:"completed",conclusion:"failure",created_at:"2026-11-29T00:30:00Z",
     html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46180000001"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46180000001/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"AI plan (no Flagsmith writes)",conclusion:"failure",
     steps:[{name:"Generate structured experiment proposal",conclusion:"failure"}]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByText(/Experiment request Run #24 failed/).waitFor();
  const notice=await page.locator("#notice").innerText();
  assert.match(notice,/Generate structured experiment proposal/);
  assert.match(notice,/actions\/runs\/46180000001/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard hides an older proposal when a different experiment request is active",async()=>{
 const proposalData={requestId:"older-request",proposal:{experimentName:"Old proposal",featureName:"fp_old",hypothesis:"A stale hypothesis.",controlLabel:"Control",treatment:{value:"Treatment",allocation:50},rolloutPercentage:10,timeframeDays:7,metric:{eventName:"old_event",name:"Old metric"}}};
 const {server,url}=await fixtureServer(report,provisioning,proposalData);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-plan-request-id","current-request"));
  await page.goto(url);
  await page.getByText(/A newer experiment request was submitted/).waitFor();
  assert.doesNotMatch(await page.locator("#latest-proposal").innerText(),/Old proposal/);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("dashboard does not attribute an older provisioning artifact to a newer failed proposal run",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46180000002,run_number:25,path:".github/workflows/plan-and-create.yml",head_branch:"main",
     status:"completed",conclusion:"failure",created_at:"2026-11-29T00:40:00Z",display_title:"FlagPilot experiment request · failed-new-plan"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46180000002/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"AI plan (no Flagsmith writes)",conclusion:"failure",steps:[{name:"Generate structured experiment proposal",conclusion:"failure"}]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector("#stage-resources-verified span")?.textContent==="Pending");
  assert.equal(await page.locator("#stage-resources-verified span").innerText(),"Pending");
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("dashboard reports the exact failed PR-promotion stage against the review run",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","fake-token");
   sessionStorage.setItem("flagpilot-promotion-review-run-id","46169935034");
   sessionStorage.setItem("flagpilot-plan-request-id","12345");
  });
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46180000003,run_number:26,path:".github/workflows/promote-pr-review.yml",
     display_title:"FlagPilot PR promotion · review-run #46169935034",
     head_branch:"main",status:"completed",conclusion:"failure",created_at:"2026-11-29T00:50:00Z",
     html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46180000003"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46180000003/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"Create Flagsmith draft after human approval",conclusion:"failure",
     steps:[{name:"Recheck source PR after approval and immediately before provisioning",conclusion:"failure"}]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByText(/PR promotion Run #26 failed/).waitFor();
  const notice=await page.locator("#promote-notice").innerText();
  assert.match(notice,/Recheck source PR after approval and immediately before provisioning/);
  assert.match(notice,/actions\/runs\/46180000003/);
  assert.match(notice,/do not assume a failed workflow created no resources/);
  assert.doesNotMatch(await page.locator("#notice").innerText(),/waiting for GitHub Actions to register the matching run/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("execution timeline maps PR promotion preparation and protected creation jobs",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46180000004,run_number:27,path:".github/workflows/promote-pr-review.yml",
     display_title:"FlagPilot PR promotion · review-run #46169935034",
     head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T00:55:00Z",
     html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46180000004"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46180000004/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[
     {name:"Verify review and prepare experiment proposal",status:"completed",conclusion:"success",steps:[]},
     {name:"Publish validated experiment proposal in FlagPilot",status:"completed",conclusion:"success",steps:[]},
     {name:"Create Flagsmith draft after human approval",status:"completed",conclusion:"success",steps:[
      {name:"Read-only Flagsmith preflight",conclusion:"success"},
      {name:"Provision real Flagsmith resources",conclusion:"success"}
     ]},
     {name:"Publish verified provisioning result to FlagPilot",status:"completed",conclusion:"success",steps:[]}
    ]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector("#stage-resources-verified span")?.textContent==="Passed");
  assert.equal(await page.locator("#stage-plan-generated span").innerText(),"Passed");
  assert.equal(await page.locator("#stage-plan-published span").innerText(),"Passed");
  assert.equal(await page.locator("#stage-create-approval span").innerText(),"Passed");
  assert.equal(await page.locator("#stage-resources-created span").innerText(),"Created");
  assert.equal(await page.locator("#stage-resources-verified span").innerText(),"Passed");
  assert.match(await page.locator("#live-status").innerText(),/PR promotion · Create draft/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("dashboard matches PR-promotion runs by reviewed run ID and shows the failing step",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","fake-token");
   sessionStorage.setItem("flagpilot-review-requested-at",String(Date.parse("2026-11-26T12:00:00.000Z")));
   sessionStorage.setItem("flagpilot-review-requested-url","https://github.com/example/app/pull/12");
   sessionStorage.setItem("flagpilot-promotion-review-run-id","12345");
  });
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[{
     id:46183000001,run_number:300,path:".github/workflows/promote-pr-review.yml",
     display_title:"FlagPilot PR promotion · review-run #12345",head_branch:"main",
     status:"completed",conclusion:"failure",created_at:"2026-11-29T01:00:00Z",
     html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46183000001"
    }]})});return;
   }
   if(path.endsWith("/actions/runs/46183000001/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"Verify review and prepare experiment proposal",conclusion:"failure",
     steps:[{name:"Convert eligible review to validated proposal",conclusion:"failure"}]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.getByText(/PR promotion Run #300 failed/).waitFor();
  const notice=await page.locator("#promote-notice").innerText();
  assert.match(notice,/Convert eligible review to validated proposal/);
  assert.match(notice,/actions\/runs\/46183000001/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("timeline prefers a newer failed PR promotion over an older successful provisioning run",async()=>{
 const oldProvisioning={...provisioning,run:{id:45912345678,publishedAt:"2026-11-29T00:55:00.000Z"}};
 const {server,url}=await fixtureServer(report,oldProvisioning);const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","fake-token"));
  await page.route("https://api.github.com/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:46180000005,run_number:28,path:".github/workflows/promote-pr-review.yml",display_title:"FlagPilot PR promotion · review-run #12345",head_branch:"main",status:"completed",conclusion:"failure",created_at:"2026-11-29T00:50:00.000Z",html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46180000005"},
     {id:45912345678,run_number:19,path:".github/workflows/plan-and-create.yml",display_title:"FlagPilot experiment request · older-success",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T00:20:00.000Z",html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/45912345678"}
    ]})});return;
   }
   if(path.endsWith("/actions/runs/46180000005/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[{
     name:"Verify review and prepare experiment proposal",status:"completed",conclusion:"failure",steps:[]
    }]})});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){
    await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;
   }
   await route.fulfill({status:404,body:"not found"});
  });
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector("#stage-plan-generated span")?.textContent==="failure");
  assert.equal(await page.locator("#stage-plan-generated span").innerText(),"failure");
  assert.match(await page.locator("#stage-plan-generated").innerText(),/PR promotion preparation failed/);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("dashboard triggers exact event verification only for the matching successful start run",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 const dispatches=[];
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>sessionStorage.setItem("flagpilot-gh-token","github_pat_test_only"));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"){
    const title="FlagPilot start · provision-45912345678 · experiment-596";
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:46160000001,run_number:12,path:".github/workflows/start-experiment.yml",display_title:title,head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T10:00:00Z",html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46160000001"},
     {id:46160000002,run_number:1,path:".github/workflows/verify-experiment-results.yml",display_title:"FlagPilot verify events · provision-45912345678 · experiment-596 · start-46160000001",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T10:05:00Z"},
     {id:46160000003,run_number:2,path:".github/workflows/verify-experiment-results.yml",display_title:"FlagPilot verify events · provision-45912345678 · experiment-596 · start-46160000001 · variant-treatment",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T10:06:00Z"}
    ]})});return;
   }
   if(path.endsWith("/actions/workflows/verify-experiment-results.yml/dispatches")&&request.method()==="POST"){
    dispatches.push(request.postDataJSON());await route.fulfill({status:204,body:""});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/jobs")){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({jobs:[]})});return;}
   await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[]})});
  });
  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector("#verify-event-delivery")?.disabled===false);
  assert.equal(await page.locator("#verify-expected-variant").inputValue(),"treatment","treatment verification should be the default next check");
  assert.equal(await page.locator("#verify-event-delivery").isEnabled(),true,"a previous treatment verification must not prevent a later refreshed check");
  assert.equal(await page.locator("#verify-event-delivery").innerText(),"Verify treatment again");
  const dispatchResponse=page.waitForResponse(response=>response.url().endsWith("/actions/workflows/verify-experiment-results.yml/dispatches")&&response.request().method()==="POST");
  await page.locator("#verify-event-delivery").click();
  await dispatchResponse;
  assert.equal(dispatches.length,1);
  assert.deepEqual(dispatches[0]?.inputs,{provision_run_id:"45912345678",experiment_id:"596",start_run_id:"46160000001",expected_variant:"treatment"});
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("embedded Recheck Flagsmith refreshes the SDK and dispatches the exact warehouse verification after a flushed enrolled conversion",async()=>{
 const provisioningData={
  run:{id:45912345678,publishedAt:"2026-11-29T10:00:00.000Z"},
  artifact:{
   target:{projectId:55341},
   createdAt:"2026-11-29T09:59:00.000Z",
   proposal:{controlLabel:"Start free trial",treatment:{key:"treatment",value:"Try it free"}},
   result:{
    feature:{id:305244,name:"fp_checkout"},
    treatment:{id:37135,key:"treatment",value:"Try it free",allocation:50},
    metric:{id:589,name:"Checkout complete",eventName:"checkout_completed"},
    experiment:{id:596,name:"Checkout test",status:"created",url:"https://app.flagsmith.com/project/55341/environment/demo/experiments/596"}
   }
  }
 };
 const {server,url}=await fixtureServer(report,provisioningData);
 const browser=await chromium.launch({headless:true});
 const dispatches=[];
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","github_pat_test_only");
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
    environmentKey:"public-development-sdk-key",
    featureName:"fp_old_feature",
    controlLabel:"Start free trial",
    eventName:"stale_event"
   }));
   window.__sdk={identify:0,getFlags:0,track:[],flush:0};
   window.flagsmith={
    async init(){},
    async identify(identity){window.__sdk.identify++;window.__sdk.identity=identity;},
    async getFlags(){window.__sdk.getFlags++;},
    getExperimentFlag(name){
     if(name!=="fp_checkout")throw new Error("The latest provisioning feature was not used: "+name);
     return{enabled:true,value:"Try it free",experiment:{id:596,name:"Checkout test",inExperiment:true}};
    },
    trackEvent(name,options){window.__sdk.track.push({name,options,identity:window.__sdk.identity});},
    async flushEvents(){window.__sdk.flush++;}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"&&request.method()==="GET"){
    const startTitle="FlagPilot start · provision-45912345678 · experiment-596";
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:46160000001,run_number:12,path:".github/workflows/start-experiment.yml",display_title:startTitle,head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T10:00:00Z",html_url:"https://github.com/Your-high-lord/flagpilot-flagsmith-agent/actions/runs/46160000001"}
    ]})});
    return;
   }
   if(path.endsWith("/actions/workflows/verify-experiment-results.yml/dispatches")&&request.method()==="POST"){
    dispatches.push(request.postDataJSON());
    await route.fulfill({status:204,body:""});
    return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/pending_deployments")||path.endsWith("/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(path.endsWith("/jobs")?{jobs:[]}:[])});
    return;
   }
   await route.fulfill({status:404,contentType:"application/json",body:"{}"});
  });
  await page.goto(url);
  const frame=page.frameLocator("#live-demo-frame");
  await frame.getByText("ENROLLED",{exact:true}).waitFor();
  assert.equal(await frame.locator("#feature-name").inputValue(),"fp_checkout","the demo must use the feature from the latest provisioning artifact");
  assert.equal(await frame.locator("#event-name").inputValue(),"checkout_completed","the exact provisioned metric event must be used");
  await frame.locator("#conversion-button").click();
  await frame.getByText(/Click Recheck Flagsmith to request warehouse verification/).waitFor();
  assert.equal(await frame.locator("#result-event").innerText(),"SDK flush completed");
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.track.length),1);
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.flush),1);
  const flagsBeforeRecheck=await frame.locator("body").evaluate(()=>window.__sdk.getFlags);
  await frame.locator("#connect-button").click();
  await frame.getByText(/Warehouse verification was submitted for experiment #596 \(treatment\)/).waitFor();
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.identify),1,"a recheck must preserve the existing visitor identity");
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.getFlags),flagsBeforeRecheck+1,"the explicit Recheck click must issue exactly one additional Flagsmith flags refresh");
  assert.equal(dispatches.length,1,"one successful recheck must trigger one warehouse verification workflow");
  assert.deepEqual(dispatches[0]?.inputs,{
   provision_run_id:"45912345678",
   experiment_id:"596",
   start_run_id:"46160000001",
   expected_variant:"treatment"
  });
  await frame.locator("#connect-button").click();
  await frame.getByText(/A warehouse refresh was already requested for this experiment/).waitFor();
  assert.equal(dispatches.length,1,"repeated rechecks inside the warehouse refresh cooldown must not dispatch duplicates");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("embedded Recheck Flagsmith never starts warehouse verification for a draft",async()=>{
 const {server,url}=await fixtureServer();
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({environmentKey:"public-development-sdk-key",featureName:"fp_checkout",controlLabel:"Continue",eventName:"checkout_completed"}));
   window.flagsmith={async init(){},async identify(){},async getFlags(){},getExperimentFlag(){return{enabled:false,value:"control"};},trackEvent(){throw new Error("A draft must not track conversions.");},async flushEvents(){throw new Error("A draft must not flush conversions.");}};
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(url);
  const frame=page.frameLocator("#live-demo-frame");
  await frame.getByText("CONNECTED · FLAG DISABLED",{exact:true}).waitFor();
  await frame.locator("#connect-button").click();
  await frame.getByText(/feature is disabled and no active experiment metadata was returned/).waitFor();
  assert.equal(await frame.locator("#conversion-button").isDisabled(),true);
  assert.equal(await frame.locator("#result-event").innerText(),"Blocked · feature disabled; no conversion sent");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("embedded Recheck Flagsmith does not dispatch warehouse verification after an uncertain SDK flush",async()=>{
 const provisioningData={
  run:{id:45912345678,publishedAt:"2026-11-29T10:00:00.000Z"},
  artifact:{
   target:{projectId:55341},
   createdAt:"2026-11-29T09:59:00.000Z",
   proposal:{controlLabel:"Start free trial",treatment:{key:"treatment",value:"Try it free"}},
   result:{
    feature:{id:305244,name:"fp_checkout"},
    treatment:{id:37135,key:"treatment",value:"Try it free",allocation:50},
    metric:{id:589,name:"Checkout complete",eventName:"checkout_completed"},
    experiment:{id:596,name:"Checkout test",status:"created"}
   }
  }
 };
 const {server,url}=await fixtureServer(report,provisioningData);
 const browser=await chromium.launch({headless:true});
 const dispatches=[];
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","github_pat_test_only");
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({environmentKey:"public-development-sdk-key",featureName:"fp_checkout",controlLabel:"Start free trial",eventName:"checkout_completed"}));
   window.__sdk={identify:0,getFlags:0,track:0,flush:0};
   window.flagsmith={
    async init(){},
    async identify(){window.__sdk.identify++;},
    async getFlags(){window.__sdk.getFlags++;},
    getExperimentFlag(){return{enabled:true,value:"Try it free",experiment:{id:596,name:"Checkout test",inExperiment:true}};},
    trackEvent(){window.__sdk.track++;},
    async flushEvents(){window.__sdk.flush++;throw new Error("simulated network timeout after SDK queueing");}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"&&request.method()==="GET"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[
     {id:46160000001,run_number:12,path:".github/workflows/start-experiment.yml",display_title:"FlagPilot start · provision-45912345678 · experiment-596",head_branch:"main",status:"completed",conclusion:"success",created_at:"2026-11-29T10:00:00Z"}
    ]})});
    return;
   }
   if(path.endsWith("/actions/workflows/verify-experiment-results.yml/dispatches")&&request.method()==="POST"){
    dispatches.push(request.postDataJSON());await route.fulfill({status:204,body:""});return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/pending_deployments")||path.endsWith("/jobs")){await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(path.endsWith("/jobs")?{jobs:[]}:[])});return;}
   await route.fulfill({status:404,contentType:"application/json",body:"{}"});
  });
  await page.goto(url);
  const frame=page.frameLocator("#live-demo-frame");
  await frame.getByText("ENROLLED",{exact:true}).waitFor();
  await frame.locator("#conversion-button").click();
  await frame.getByText(/Delivery uncertain · do not retry/).waitFor();
  const flagsBeforeRecheck=await frame.locator("body").evaluate(()=>window.__sdk.getFlags);
  await frame.locator("#connect-button").click();
  await frame.getByText(/no confirmed SDK flush.*automatic warehouse verification is blocked/i).waitFor();
  assert.equal(await frame.locator("#result-event").innerText(),"Delivery uncertain · do not retry");
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.track),1);
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.flush),1);
  assert.equal(await frame.locator("body").evaluate(()=>window.__sdk.getFlags),flagsBeforeRecheck+1,"Recheck must make exactly one additional SDK refresh even when the prior flush was uncertain");
  assert.equal(dispatches.length,0,"an uncertain SDK flush must never be presented as a verified warehouse-ingestion request");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("embedded Recheck fails closed when the latest provisioning artifact cannot be refreshed",async()=>{
 const provisioningData={
  run:{id:45912345678,publishedAt:"2026-11-29T10:00:00.000Z"},
  artifact:{
   target:{projectId:55341},
   createdAt:"2026-11-29T09:59:00.000Z",
   proposal:{controlLabel:"Start free trial",treatment:{key:"treatment",value:"Try it free"}},
   result:{
    feature:{id:305244,name:"fp_checkout"},
    treatment:{id:37135,key:"treatment",value:"Try it free",allocation:50},
    metric:{id:589,name:"Checkout complete",eventName:"checkout_completed"},
    experiment:{id:596,name:"Checkout test",status:"created"}
   }
  }
 };
 const {server,url}=await fixtureServer(report,provisioningData);
 const browser=await chromium.launch({headless:true});
 const dispatches=[];
 const startDispatches=[];
 let failProvisioningRefresh=false;
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   sessionStorage.setItem("flagpilot-gh-token","github_pat_test_only");
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
    environmentKey:"public-development-sdk-key",featureName:"fp_old_feature",
    controlLabel:"Start free trial",eventName:"stale_event"
   }));
   window.__sdk={identify:0,getFlags:0,track:[],flush:0};
   window.flagsmith={
    async init(){},
    async identify(identity){window.__sdk.identify++;window.__sdk.identity=identity;},
    async getFlags(){window.__sdk.getFlags++;},
    getExperimentFlag(name){
     if(name!=="fp_checkout")throw new Error("The latest provisioning feature was not used: "+name);
     return{enabled:true,value:"Try it free",experiment:{id:596,name:"Checkout test",inExperiment:true}};
    },
    trackEvent(name,options){window.__sdk.track.push({name,options,identity:window.__sdk.identity});},
    async flushEvents(){window.__sdk.flush++;}
   };
  });
  await page.route(/\/data\/latest-provisioning\.json\?ts=/,async route=>{
   if(failProvisioningRefresh){
    await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"temporarily unavailable"})});
    return;
   }
   await route.continue();
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.route("https://api.github.com/**",async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent/actions/runs"&&request.method()==="GET"){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({workflow_runs:[]})});
    return;
   }
   if(path.endsWith("/actions/workflows/verify-experiment-results.yml/dispatches")&&request.method()==="POST"){
    dispatches.push(request.postDataJSON());
    await route.fulfill({status:204,body:""});
    return;
   }
   if(path.endsWith("/actions/workflows/start-experiment.yml/dispatches")&&request.method()==="POST"){
    startDispatches.push(request.postDataJSON());
    await route.fulfill({status:204,body:""});
    return;
   }
   if(path==="/repos/Your-high-lord/flagpilot-flagsmith-agent"){await route.fulfill({status:200,contentType:"application/json",body:"{}"});return;}
   if(path.endsWith("/pending_deployments")||path.endsWith("/jobs")){
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(path.endsWith("/jobs")?{jobs:[]}:[])});
    return;
   }
   await route.fulfill({status:404,contentType:"application/json",body:"{}"});
  });
  await page.goto(url);
  const frame=page.frameLocator("#live-demo-frame");
  await frame.getByText("ENROLLED",{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector("#start-form button[type=submit]")?.disabled===false);
  await frame.locator("#conversion-button").click();
  await frame.getByText(/Click Recheck Flagsmith to request warehouse verification/).waitFor();
  assert.equal(await frame.locator("#result-event").innerText(),"SDK flush completed");
  failProvisioningRefresh=true;
  await frame.locator("#connect-button").click();
  await frame.getByText(/Could not revalidate the latest published provisioning artifact.*No warehouse workflow was submitted/i).waitFor();
  assert.equal(dispatches.length,0,"a cached provisioning artifact must never authorize a warehouse workflow after the fresh artifact fetch fails");
  assert.equal(await page.locator("#start-form button[type=submit]").isDisabled(),true,"the protected-start action must be disabled while the last artifact is only displayable, not freshly verified");
  await page.locator("#start-form").evaluate(form=>form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
  assert.equal(startDispatches.length,0,"a stale provisioning artifact must never authorize an experiment-start workflow");
  assert.equal(await frame.locator("#result-event").innerText(),"SDK flush completed","a failed metadata refresh must not rewrite the confirmed SDK flush state");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});


test("a disabled identity outside a running experiment rollout can generate a new visitor and become enrolled",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({
    environmentKey:"public-development-sdk-key",featureName:"fp_checkout",
    controlLabel:"Start free trial",eventName:"checkout_completed"
   }));
   window.__identities=[];
   window.__conversionEvents=[];
   window.flagsmith={
    async init(){},
    async identify(identity){window.__identities.push(identity);},
    async getFlags(){},
    getExperimentFlag(){
     const isEnrolled=window.__identities.length>1;
     return isEnrolled
      ?{enabled:true,value:"control",experiment:{id:1830,name:"FlagPilot signup experiment",inExperiment:true}}
      :{enabled:false,value:"control",experiment:{id:1830,name:"FlagPilot signup experiment",inExperiment:false}};
    },
    trackEvent(name){window.__conversionEvents.push(name);},
    async flushEvents(){}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.getByText("CONNECTED · NOT ENROLLED",{exact:true}).waitFor();
  assert.equal(await page.locator("#result-feature").innerText(),"fp_checkout");
  assert.equal(await page.locator("#result-value").innerText(),"control");
  assert.equal(await page.locator("#result-exposure").innerText(),"Not enrolled · FlagPilot signup experiment (#1830)");
  assert.equal(await page.locator("#result-event").innerText(),"Not enrolled · no conversion sent");
  assert.match(await page.locator("#conversion-status").innerText(),/outside the FlagPilot signup experiment.*Generate a new demo visitor/);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.equal(await page.locator("#new-visitor").isDisabled(),false,"a running experiment with an out-of-cohort identity must permit a fresh synthetic visitor");
  const previousIdentity=await page.locator("#identity-value").innerText();
  await page.locator("#new-visitor").click();
  await page.getByText("ENROLLED",{exact:true}).waitFor();
  assert.notEqual(await page.locator("#identity-value").innerText(),previousIdentity,"the new visitor must use a different stable Flagsmith identity");
  assert.equal(await page.locator("#conversion-button").isDisabled(),false,"the newly assigned cohort identity may perform its one synthetic conversion");
  assert.equal(await page.locator("#conversion-button").innerText(),"Start free trial");
  assert.deepEqual(await page.evaluate(()=>window.__conversionEvents),[],"enrolment alone must not generate a conversion");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

test("an enrolled experiment identity with a disabled feature is shown as a configuration inconsistency",async()=>{
 const {server,url}=await fixtureServer();const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.addInitScript(()=>{
   localStorage.setItem("flagpilot-demo-config-v1",JSON.stringify({environmentKey:"public-development-sdk-key",featureName:"fp_checkout",controlLabel:"Start free trial",eventName:"checkout_completed"}));
   window.flagsmith={
    async init(){},async identify(){},
    getExperimentFlag(){return{enabled:false,value:"control",experiment:{id:1830,name:"FlagPilot signup experiment",inExperiment:true}};},
    trackEvent(){throw new Error("Disabled feature must not record conversion events.");},
    async flushEvents(){throw new Error("Disabled feature must not flush conversions.");}
   };
  });
  await page.route("https://cdn.jsdelivr.net/npm/@flagsmith/flagsmith@12.5.0/index.js",route=>route.fulfill({status:200,contentType:"text/javascript",body:""}));
  await page.goto(new URL("store.html",url).href);
  await page.getByText("CONNECTED · CONFIGURATION ERROR",{exact:true}).waitFor();
  assert.match(await page.locator("#result-exposure").innerText(),/reports enrolment, but feature is disabled/);
  assert.match(await page.locator("#connection-feedback").innerText(),/inExperiment=true but enabled=false/);
  assert.equal(await page.locator("#conversion-button").isDisabled(),true);
  assert.equal(await page.locator("#new-visitor").isDisabled(),true,"do not generate more identities when the service reports an enrolled-but-disabled inconsistency");
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
