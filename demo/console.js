(()=>{const $=id=>document.getElementById(id),REPO="Your-high-lord/flagpilot-flagsmith-agent";let token=sessionStorage.getItem("flagpilot-gh-token")||"",latestReport=null,latestProvisioning=null,provisioningFresh=false,refreshBusy=false,lastLiveMarkup="",monitorTimer=null,monitorGeneration=0,lastSuccessfulStartNotified=0,lastReportSignature=null,lastProposalSignature=null,lastProvisioningSignature=null,lastCreationJobsRunId=null,lastCreationJobsFetchedAt=0,lastCreationJobs=null,lastEvidenceSignature=null,latestStartRuns=[],lastEventVerificationRequest=null,embeddedVerificationBusy=false;const liveFeedback=$("live-feedback");const requestedReviewAt=()=>Number(sessionStorage.getItem("flagpilot-review-requested-at")||0);const form=$("plan-form"),request=$("request"),count=$("count"),notice=$("notice"),live=$("live-status");function headers(){return{Accept:"application/vnd.github+json",Authorization:"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"}}async function gh(path,options={}){if(!token)throw Error("Connect a GitHub fine-grained token first.");const r=await fetch("https://api.github.com"+path,{...options,headers:{...headers(),...(options.headers||{})}});if(!r.ok)throw Error("GitHub API "+r.status+": "+(await r.text()).slice(0,220));return r.status===204?null:r.json()}function expectedReviewIsStale(requestedAt,reportTime,reportUrl,expectedUrl,reportRequestId,expectedRequestId){return requestedAt>0&&(!Number.isFinite(reportTime)||reportTime<requestedAt||Boolean(expectedUrl&&reportUrl!==expectedUrl)||Boolean(expectedRequestId&&reportRequestId!==expectedRequestId));}function getPromotionEligibility(report){
 const pr=report?.pullRequest,review=report?.review,metric=review?.metric,plan=review?.instrumentationPlan,evidence=report?.instrumentationEvidence;
 const reasons=[];
 if(pr?.truncated!==false||!Array.isArray(pr?.changedFiles)||pr.reportedChangedFileCount!==pr.changedFiles.length||!(/^[0-9a-f]{40}$/i.test(pr.headSha||""))||!(/^[0-9a-f]{40}$/i.test(pr.baseSha||"")))reasons.push("the PR review is incomplete or missing immutable commit evidence");
 if(pr?.draft!==false)reasons.push("the source pull request is draft or its draft status is unverified");
 if(typeof pr?.baseRef!=="string"||!pr.baseRef||typeof pr?.defaultBranch!=="string"||!pr.defaultBranch||pr.baseRef!==pr.defaultBranch)reasons.push("the source pull request does not target the verified repository default branch");
 if(review?.verdict!=="ready_for_experiment")reasons.push("the AI verdict is not ready_for_experiment");
 if(metric?.instrumentation!=="present")reasons.push("the metric event is not marked present");
 if(plan?.status!=="verified"||plan?.eventName!==metric?.eventName)reasons.push("the instrumentation plan is not verified for the exact metric event");
 if(!Array.isArray(review?.codeTargets)||review.codeTargets.length===0)reasons.push("no changed-code location is identified");
 if(review?.implementationPlan?.status==="not_applicable")reasons.push("the implementation plan is not applicable");
 if(evidence?.status!=="flagsmith_sdk_call_found"||evidence?.eventName!==metric?.eventName||evidence?.sourceSha!==pr?.headSha||!Array.isArray(evidence?.failedFiles)||evidence.failedFiles.length!==0||!Array.isArray(evidence?.matches)||evidence.matches.length===0)reasons.push("the independent scan did not verify the exact Flagsmith SDK event at the reviewed commit");
 const featureMatches=Array.isArray(evidence?.experimentFeatureMatches)?evidence.experimentFeatureMatches:[];
 const featureNames=[...new Set(featureMatches.map(match=>match?.featureName).filter(name=>typeof name==="string"))];
 const targetFiles=new Set((Array.isArray(review?.codeTargets)?review.codeTargets:[]).map(target=>target?.file).filter(file=>typeof file==="string"));
 if(featureNames.length!==1||featureNames[0]!==review?.flag?.name||!featureMatches.some(match=>match?.featureName===review?.flag?.name&&targetFiles.has(match?.file)))reasons.push("the exact experiment feature key is not verified in the changed source code");
 return {eligible:reasons.length===0,reasons};
}
function updatePromotionAvailability(eligibility){
 const checkbox=$("promotion-confirm"),button=$("promote-form")?.querySelector("button[type=submit]"),status=$("promotion-eligibility");
 if(!checkbox||!button||!status)return;
 checkbox.checked=false;
 checkbox.disabled=!eligibility.eligible;
 button.disabled=!eligibility.eligible;
 status.className=eligibility.eligible?"notice green-callout":"notice";
 status.textContent=eligibility.eligible
  ?"Source, review and feature-key checks passed. Review the proposal before authorising draft creation; event delivery is verified after the separate start approval."
  :"Promotion blocked: "+eligibility.reasons.join("; ")+". This report remains analysis-only. Use New experiment to generate a separate proposal; do not attest to event delivery that has not been verified.";
}

async function loadReport(){
 const box=$("report-content"),badge=$("report-verdict"),actions=$("report-actions");
 const expectedAt=requestedReviewAt(),expectedUrl=sessionStorage.getItem("flagpilot-review-requested-url");
 if(!expectedAt||!expectedUrl){
  const signature="no-pr-submitted-in-this-session";
  latestReport=null;
  updatePromotionAvailability({eligible:false,reasons:["No current PR review report is available"]});
  if(lastReportSignature!==signature){
   lastReportSignature=signature;actions.hidden=true;$("review-run-id").value="";$("patch-download").hidden=true;
   badge.textContent="No current PR review";badge.className="pill";
   box.textContent="Paste a pull request URL and click Analyse this PR. Previous reports from other browser sessions are not reused or offered for promotion.";
  }
  return;
 }
 try{const r=await fetch("reports/latest.json?ts="+Date.now(),{cache:"no-store"});if(!r.ok)throw Error("No published review yet.");const d=await r.json(),v=d.review,expectedAt=requestedReviewAt(),expectedUrl=sessionStorage.getItem("flagpilot-review-requested-url"),expectedRequestId=sessionStorage.getItem("flagpilot-review-request-id"),reportTime=Date.parse(d.createdAt||"");const signature=JSON.stringify([d,expectedAt,expectedUrl,expectedRequestId]);latestReport=d;if(signature===lastReportSignature)return;lastReportSignature=signature;const staleReport=expectedReviewIsStale(expectedAt,reportTime,d.pullRequest?.url,expectedUrl,d.requestId,expectedRequestId);if(staleReport){latestReport=null;updatePromotionAvailability({eligible:false,reasons:["Waiting for the report for the newly selected pull request"]});actions.hidden=true;$("review-run-id").value="";badge.textContent="Waiting for this report";badge.className="pill";box.textContent="A newer PR review was requested. The published report is older or belongs to a different pull request, so it is hidden and cannot be promoted. Check the latest GitHub Actions run; this request has not produced a report yet.";return}latestReport=d;if(!v)throw Error("Report format is not recognised.");const source=d.instrumentationEvidence||{};const featureNames=Array.isArray(source.experimentFeatureMatches)?[...new Set(source.experimentFeatureMatches.map(match=>match.featureName).filter(name=>typeof name==="string"))]:[];const eligibility=getPromotionEligibility(d);const eligible=eligibility.eligible;updatePromotionAvailability(eligibility);badge.textContent=eligible?"Ready for promotion":v.verdict==="ready_for_experiment"?"Opportunity · instrumentation required":String(v.verdict||"review complete").replaceAll("_"," ");const pill=eligible?"green":v.verdict==="ready_for_experiment"?"amber":v.verdict==="needs_engineering_work"?"amber":"purple-pill";badge.className="pill "+pill;const list=a=>Array.isArray(a)&&a.length?a.map(x=>"<li>"+esc(x)+"</li>").join(""):"<li>None recorded.</li>";const variants=(v.variants||[]).map(x=>"<div class='report-variant'><b>"+esc(x.key)+" · "+esc(x.allocation)+"%</b><span>"+esc(x.label)+"</span></div>").join("");box.innerHTML="<div class='report-meta'><a href='"+esc(d.pullRequest.url)+"' target='_blank' rel='noreferrer'>"+esc(d.pullRequest.title||d.pullRequest.url)+" ↗</a><span>"+esc(new Date(d.createdAt).toLocaleString())+"</span><span>Draft: "+(d.pullRequest.draft===true?"Yes":d.pullRequest.draft===false?"No":"Unknown")+" · Base: "+esc(d.pullRequest.baseRef||"unknown")+" (default: "+esc(d.pullRequest.defaultBranch||"unknown")+")</span></div><h3>What changed</h3><p>"+esc(v.changeSummary)+"</p><h3>Experiment opportunity</h3><p>"+esc(v.experimentOpportunity)+"</p><h3>Hypothesis</h3><blockquote>"+esc(v.hypothesis)+"</blockquote><h3>Suggested flag · "+esc(v.flag.name)+"</h3><div class='report-variants'>"+variants+"</div><h3>Metric · "+esc(v.metric.eventName)+"</h3><p>"+esc(v.metric.name)+" — "+esc(v.metric.trigger)+"</p><p><b>Instrumentation:</b> "+esc(v.metric.instrumentation)+"</p><h3>Instrumentation plan · "+esc(v.instrumentationPlan.status)+"</h3><p>"+esc(v.instrumentationPlan.recommendation)+"</p><p><b>Trigger:</b> "+esc(v.instrumentationPlan.trigger)+"</p><p><b>Properties:</b> "+esc((v.instrumentationPlan.properties||[]).join(", ")||"Not specified")+"</p><h3>Implementation plan · "+esc(v.implementationPlan.status)+"</h3><p>"+esc(v.implementationPlan.summary)+"</p><ul>"+list(v.implementationPlan.steps)+"</ul><p><b>Patch note:</b> "+esc(v.implementationPlan.patchNote)+"</p><h3>Tests to add</h3><ul>"+list(v.implementationPlan.tests)+"</ul><h3>Code locations</h3><ul>"+list((v.codeTargets||[]).map(x=>x.file+" — "+x.reason+" Suggested: "+x.suggestedChange))+"</ul><h3>Risks</h3><ul>"+list(v.risks)+"</ul><h3>Human approval questions</h3><ul>"+list(v.approvalQuestions)+"</ul><p><b>Next step:</b> "+esc(v.nextStep)+"</p><p class='report-foot'>Analysis only. This report does not edit the pull request or change Flagsmith resources.</p>";box.innerHTML+="<h3>Independent source-code check</h3><p><b>"+esc(source.status||"not available")+"</b> — "+esc(source.note||"No source evidence recorded.")+"</p><p><b>Reviewed commit:</b> <code>"+esc(source.sourceSha||"not recorded")+"</code></p><p><b>Experiment feature key:</b> <code>"+esc(featureNames.join(", ")||"not verified")+"</code></p><p class='report-foot'>Source-code matches do not prove event delivery. Verify actual event ingestion after the experiment has started and a synthetic enrolled identity has sent the conversion.</p>";actions.hidden=false;const run=$("report-run");run.hidden=true;if(d.workflowRunUrl){const match=d.workflowRunUrl.match(/\/actions\/runs\/(\d+)$/);if(match)$("review-run-id").value=match[1]}const patch=$("patch-download");if(v.implementationPlan.patch){patch.href="data:text/plain;charset=utf-8,"+encodeURIComponent(v.implementationPlan.patch);patch.hidden=false}else patch.hidden=true}catch(e){
  const requestedAt=requestedReviewAt(),currentTime=Date.parse(latestReport?.createdAt||"");
  const mustHide=expectedReviewIsStale(requestedAt,currentTime,latestReport?.pullRequest?.url,sessionStorage.getItem("flagpilot-review-requested-url"),latestReport?.requestId,sessionStorage.getItem("flagpilot-review-request-id"));
  if(mustHide||lastReportSignature===null){
   lastReportSignature="unavailable";
   latestReport=null;actions.hidden=true;$("review-run-id").value="";
   badge.textContent=mustHide?"Waiting for this report":"Waiting for report";badge.className="pill";
   box.textContent=mustHide?"A new PR review was submitted. The previous report is hidden until the fresh report for the selected PR is published.":"No published review report is available. Submit a PR review and refresh after the workflow completes.";
  }
 }}async function loadProvisioning(){
  const box=$("latest-provisioning");
  provisioningFresh=false;
  $("start-form").querySelector("button[type=submit]").disabled=true;
  try{
   const response=await fetch("data/latest-provisioning.json?ts="+Date.now(),{cache:"no-store"});
   if(!response.ok)throw Error("No provisioning result.");
   const data=await response.json(),a=data.artifact||{},result=a.result||{},exp=result.experiment||{},feature=result.feature||{},metric=result.metric||{},runId=Number(data.run&&data.run.id),signature=JSON.stringify(data);
   if(!Number.isSafeInteger(runId)||runId<=0||!Number.isSafeInteger(Number(exp.id))||!Number.isSafeInteger(Number(a.target&&a.target.projectId)))throw Error("Provisioning result incomplete.");
   if(signature===lastProvisioningSignature&&latestProvisioning){provisioningFresh=true;$("start-form").querySelector("button[type=submit]").disabled=false;return latestProvisioning;}
   const previousRun=latestProvisioning?.run?.id;latestProvisioning=data;lastProvisioningSignature=signature;provisioningFresh=true;if(previousRun&&Number(previousRun)!==runId){$("demo-verified").checked=false;}$("provision-run-id").value=String(runId);$("start-experiment-id").value=String(exp.id);
   $("start-form").querySelector("button[type=submit]").disabled=false;
   box.innerHTML="<b>Latest verified provisioning result</b><p>"+esc(exp.name)+" · Experiment #"+esc(exp.id)+" · "+esc(exp.status||"created")+"</p><p>Feature: <code>"+esc(feature.name||"")+"</code></p><p>Metric: <code>"+esc(metric.eventName||"")+"</code></p><p>Provisioning run #"+esc(runId)+" · Project "+esc(a.target.projectId)+"</p><small>Request: "+esc(data.requestId||"legacy")+". Start approval revalidates the original artifact and live Flagsmith configuration.</small>";
   const resourceLinks=$("latest-resource-links");
   const safeUrl=value=>typeof value==="string"&&value.startsWith("https://app.flagsmith.com/")?value:null;
   const featureUrl=safeUrl(feature.url),experimentUrl=safeUrl(exp.url);
   resourceLinks.hidden=false;
   resourceLinks.innerHTML="<div class='resource'><b>Feature flag</b><code>#"+esc(result.feature?.id)+"</code><span>"+esc(feature.name||"")+"</span>"+(featureUrl?" <a href='"+esc(featureUrl)+"' target='_blank' rel='noreferrer'>Open in Flagsmith ↗</a>":"")+"</div><div class='resource'><b>Treatment variation</b><code>#"+esc(result.treatment?.id)+"</code><span>"+esc(result.treatment?.value||"")+" · "+esc(result.treatment?.key||"")+"</span></div><div class='resource'><b>Primary metric</b><code>#"+esc(metric.id)+"</code><span>"+esc(metric.name||"")+" · "+esc(metric.eventName||"")+"</span></div><div class='resource'><b>Experiment</b><code>#"+esc(exp.id)+"</code><span>"+esc(exp.name||"")+" · "+esc(exp.status||"")+"</span>"+(experimentUrl?" <a href='"+esc(experimentUrl)+"' target='_blank' rel='noreferrer'>Open in Flagsmith ↗</a>":"")+"</div>";
   return data;
  }catch(e){
   provisioningFresh=false;
   $("start-form").querySelector("button[type=submit]").disabled=true;
   if(!latestProvisioning){lastProvisioningSignature="unavailable";$("provision-run-id").value="";$("start-experiment-id").value="";$("start-form").querySelector("button[type=submit]").disabled=true;box.textContent="No current successful provisioning result is available. FlagPilot will populate these details automatically after it creates and verifies a draft. Historical experiment IDs are not selected.";}else{box.textContent="Could not refresh provisioning status; keeping the last verified result for display only. "+e.message;}
   return null;
  }
 }
 async function loadProposal(){
 const box=$("latest-proposal");
 try{
  const response=await fetch("data/latest-proposal.json?ts="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw Error("No generated proposal is published yet.");
  const raw=await response.json(),p=raw.proposal||raw,expectedRequestId=sessionStorage.getItem("flagpilot-plan-request-id"),signature=JSON.stringify([raw,expectedRequestId]);if(signature===lastProposalSignature)return;lastProposalSignature=signature;
  if(expectedRequestId&&raw.requestId!==expectedRequestId){box.textContent="A newer experiment request was submitted. This proposal belongs to an earlier request and is hidden until the new proposal is published.";return;}
  if(!p.experimentName||!p.featureName||!p.hypothesis||!p.metric||!p.treatment)throw Error("Proposal artifact is incomplete.");
  box.innerHTML="<b>Latest AI-generated proposal · review before approval</b><p><strong>"+esc(p.experimentName)+"</strong></p><p>"+esc(p.hypothesis)+"</p><p>Feature: <code>"+esc(p.featureName)+"</code> · Rollout: "+esc(p.rolloutPercentage)+"% · Window: "+esc(p.timeframeDays)+" days</p><div class='proposal-variants'><div><b>Control</b><span>"+esc(p.controlLabel)+" · "+esc(100-p.treatment.allocation)+"%</span></div><div><b>Treatment</b><span>"+esc(p.treatment.value)+" · "+esc(p.treatment.allocation)+"%</span></div></div><p>Metric: <code>"+esc(p.metric.eventName)+"</code> · "+esc(p.metric.name)+"</p><small>Review this proposal before approving the protected Flagsmith creation step. No resource is created by displaying this proposal.</small>";
 }catch(e){if(lastProposalSignature===null){lastProposalSignature="unavailable";box.textContent="No new proposal yet. After you submit a request, the generated proposal will appear here.";} }
}
function stopMonitoring(){
 monitorGeneration++;
 if(monitorTimer){clearTimeout(monitorTimer);monitorTimer=null;}
}
function startMonitoring(){
 stopMonitoring();
 const generation=monitorGeneration;
 const tick=async()=>{
  if(generation!==monitorGeneration||!token||document.visibilityState==="hidden")return;
  await refresh();
  if(generation===monitorGeneration&&token&&document.visibilityState==="visible")monitorTimer=setTimeout(tick,12000);
 };
 void tick();
}
function setTimelineStage(id,state,title,detail,label){
 const node=$(id);if(!node)return;
 node.className=state;
 node.querySelector("b").textContent=title;
 node.querySelector("small").textContent=detail;
 node.querySelector("span").textContent=label;
}
async function updateCreationTimeline(runs){
 const candidates=runs.filter(run=>
  (run.path===".github/workflows/plan-and-create.yml"||run.path===".github/workflows/promote-pr-review.yml")&&run.head_branch==="main"
 ).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const provisionRunId=String(latestProvisioning?.run?.id||"");
 const provisionRun=candidates.find(run=>String(run.id)===provisionRunId);
 const provisionRunCreatedAt=Date.parse(provisionRun?.created_at||"");
 const newerRun=provisionRun&&Number.isFinite(provisionRunCreatedAt)
  ?candidates.find(run=>Date.parse(run.created_at)>provisionRunCreatedAt)
  :null;
 const latestPlan=newerRun||provisionRun||candidates[0];
 if(!latestPlan){
  if(latestProvisioning){
   ["stage-plan-request","stage-plan-generated","stage-plan-published","stage-create-approval","stage-resources-created","stage-resources-verified"].forEach((id,i)=>setTimelineStage(id,"done",["Request received","Gemini plan generated","Validation & preflight","Human approval to create","Create feature, variation, metric and draft","Verify resources"][i],"Verified provisioning result is available.","Complete"));
  }
  return;
 }
 let jobs=lastCreationJobs;
 if(lastCreationJobsRunId!==latestPlan.id||Date.now()-lastCreationJobsFetchedAt>12000){
  try{
   const result=await gh("/repos/"+REPO+"/actions/runs/"+latestPlan.id+"/jobs?per_page=30");
   jobs=result.jobs||[];lastCreationJobs=jobs;lastCreationJobsRunId=latestPlan.id;lastCreationJobsFetchedAt=Date.now();
  }catch(error){if(!jobs)throw error;}
 }
 const byName=name=>jobs.find(job=>job.name===name);
 const isPromotion=latestPlan.path===".github/workflows/promote-pr-review.yml";
 const proposalJob=byName(isPromotion?"Verify review and prepare experiment proposal":"AI plan (no Flagsmith writes)");
 const publish=byName("Publish validated experiment proposal in FlagPilot");
 const create=byName(isPromotion?"Create Flagsmith draft after human approval":"Create feature, metric and draft experiment");
 const result=byName("Publish verified provisioning result to FlagPilot");
 const status=(job,successTitle,waitingTitle,failureTitle,waitingDetail)=>{
  if(!job)return{state:"",title:waitingTitle,detail:waitingDetail,label:"Pending"};
  if(job.conclusion==="success")return{state:"done",title:successTitle,detail:"Verified in workflow Run #"+latestPlan.run_number+".",label:"Passed"};
  if(job.conclusion&&job.conclusion!=="success")return{state:"failed",title:failureTitle,detail:"Workflow reported "+job.conclusion+" in Run #"+latestPlan.run_number+".",label:job.conclusion};
  if(job.status==="waiting")return{state:"wait",title:waitingTitle,detail:"Waiting for protected human approval in Run #"+latestPlan.run_number+".",label:"Awaiting"};
  return{state:"",title:waitingTitle,detail:waitingDetail,label:job.status||"Pending"};
 };
 const first=latestPlan.status==="completed"&&latestPlan.conclusion==="success";
 setTimelineStage("stage-plan-request","done","Request received",(isPromotion?"PR promotion":"Experiment request")+" captured by Run #"+latestPlan.run_number+".","Received");
 const a=status(
  proposalJob,
  isPromotion?"PR review verified & proposal prepared":"Gemini plan generated",
  isPromotion?"Verifying PR review and preparing proposal":"Gemini planning in progress",
  isPromotion?"PR promotion preparation failed":"Gemini planning failed",
  isPromotion?"Waiting for complete source review, freshness checks and validated proposal.":"Waiting for the structured proposal."
 );
 setTimelineStage("stage-plan-generated",a.state,a.title,a.detail,a.label);
 const publishState=status(publish,"Proposal validated & published","Proposal validation and publication","Proposal publication failed","Waiting for schema validation and publication to the console.");
 const preflight=(create?.steps||[]).find(step=>/read-only Flagsmith preflight/i.test(step.name||""));
 const preflightPassed=preflight?.conclusion==="success";
 const stage3State=publishState.state;
 const stage3Detail=publishState.label==="Passed"?"Validated experiment proposal was published to FlagPilot in Run #"+latestPlan.run_number+".":publishState.detail;
 setTimelineStage("stage-plan-published",stage3State,"Proposal validation & publication",stage3Detail,publishState.label);
 const c=status(create,"Flagsmith creation approved","Human approval to create","Flagsmith creation failed","Waiting for the protected flagsmith-create approval.");
 setTimelineStage("stage-create-approval",c.state,c.title,c.detail,c.label);
 const createStep=(create?.steps||[]).find(step=>step.name==="Provision real Flagsmith resources");
 const created=createStep?.conclusion==="success";
 setTimelineStage("stage-resources-created",created?"done":createStep?.conclusion&&createStep.conclusion!=="success"?"failed":create?.status==="waiting"?"wait":"",created?"Flagsmith resources created":"Read-only preflight & resource creation",created?"Read-only preflight passed; feature, treatment, metric and draft were created and read back.":"After approval, FlagPilot checks the target before creating resources.",created?"Created":createStep?.conclusion||"Pending");
 const verified=result?.conclusion==="success"||Boolean(latestProvisioning&&String(latestProvisioning.run?.id)===String(latestPlan.id));
 setTimelineStage("stage-resources-verified",verified?"done":result?.conclusion&&result.conclusion!=="success"?"failed":"",verified?"Verify resources":"Verify resources",verified?"Management API read-back and provisioning artifact publication succeeded.":"Waiting for resource read-back and publication.",verified?"Passed":result?.conclusion||"Pending");
 if(!first&&latestProvisioning&&String(latestProvisioning.run?.id)===String(latestPlan.id)){
  ["stage-plan-request","stage-plan-generated","stage-plan-published","stage-create-approval","stage-resources-created","stage-resources-verified"].forEach((id,i)=>setTimelineStage(id,"done",["Request received","Gemini plan generated","Proposal validated & published","Human approval to create","Flagsmith resources created","Verify resources"][i],"Confirmed by successful provisioning Run #"+latestPlan.run_number+".","Complete"));
 }
}
function warehouseVerificationCooldownKey(provisionRunId,experimentId,startRunId){
 // Flagsmith throttles result refreshes per experiment, regardless of selected variant.
 return "flagpilot-warehouse-verification:"+[provisionRunId,experimentId,startRunId].join(":");
}
async function handleEmbeddedWarehouseVerification(event){
 const frame=$("live-demo-frame");
 const data=event.data;
 if(event.origin!==window.location.origin||event.source!==frame?.contentWindow||
  data?.type!=="flagpilot-warehouse-verification-request")return;
 const requestId=data.requestId;
 const respond=(status,message)=>{
  frame?.contentWindow?.postMessage({type:"flagpilot-warehouse-verification-result",requestId,status,message},window.location.origin);
 };
 if(typeof requestId!=="string"||!/^[0-9a-f-]{36}$/i.test(requestId)||
  !Number.isSafeInteger(data.experimentId)||data.experimentId<=0||
  !["control","treatment"].includes(data.variant)){
  respond("rejected","FlagPilot rejected an invalid warehouse-verification request. No GitHub workflow was submitted.");
  return;
 }
 if(embeddedVerificationBusy){
  respond("pending","FlagPilot is already validating a warehouse-verification request. Check Runs & approvals before trying again.");
  return;
 }
 embeddedVerificationBusy=true;
 try{
  if(!token)throw new Error("Connect GitHub in the FlagPilot dashboard first. No warehouse workflow was submitted.");
  const freshProvisioning=await loadProvisioning();
  if(!freshProvisioning)throw new Error("Could not revalidate the latest published provisioning artifact. No warehouse workflow was submitted; refresh the dashboard and retry after the latest artifact is available.");
  const artifact=freshProvisioning.artifact||{},result=artifact.result||{},proposal=artifact.proposal||{};
  const provisionRunId=String(freshProvisioning.run?.id||"");
  const experimentId=Number(result.experiment?.id);
  const featureId=Number(result.feature?.id),metricId=Number(result.metric?.id);
  if(!/^[1-9][0-9]*$/.test(provisionRunId)||!Number.isSafeInteger(experimentId)||experimentId<=0||
   !Number.isSafeInteger(featureId)||featureId<=0||!Number.isSafeInteger(metricId)||metricId<=0||
   typeof result.metric?.eventName!=="string"||!result.metric.eventName||
   typeof result.treatment?.key!=="string"||!result.treatment.key||
   typeof result.treatment?.value!=="string"||!result.treatment.value)
   throw new Error("The latest provisioning artifact is incomplete. No warehouse workflow was submitted.");
  if(data.experimentId!==experimentId)
   throw new Error("The embedded demo is checking experiment #"+data.experimentId+", but the latest verified provisioning artifact is experiment #"+experimentId+". Refresh the demo before checking delivery.");
  if(data.featureName!==result.feature.name)
   throw new Error("The embedded demo is checking feature \""+String(data.featureName||"")+"\" but the latest verified provisioning artifact requires \""+result.feature.name+"\". Refresh the demo before checking delivery.");
  if(data.eventName!==result.metric.eventName)
   throw new Error("The embedded demo is using event \""+String(data.eventName||"")+"\" but the latest verified metric requires the exact event \""+result.metric.eventName+"\". Refresh the demo before checking delivery.");
  if(data.variant==="control"&&data.variationValue!=="control"&&data.variationValue!==proposal.controlLabel)
   throw new Error("The SDK-returned control value does not match the latest provisioning artifact.");
  if(data.variant==="treatment"&&data.variationValue!==result.treatment.value)
   throw new Error("The SDK-returned treatment value does not match the latest provisioned variation.");
  const runData=await gh("/repos/"+REPO+"/actions/runs?branch=main&per_page=100");
  latestStartRuns=relevantStartRuns(runData.workflow_runs||[]);
  const expectedStartTitle="FlagPilot start · provision-"+provisionRunId+" · experiment-"+experimentId;
  const successfulStart=latestStartRuns.filter(run=>run.path===".github/workflows/start-experiment.yml"&&
   run.head_branch==="main"&&run.display_title===expectedStartTitle&&run.status==="completed"&&run.conclusion==="success")
   .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
  if(!successfulStart)
   throw new Error("Experiment #"+experimentId+" has no matching successful protected start run. Start and verify it before requesting warehouse ingestion verification.");
  const startRunId=String(successfulStart.id);
  const expectedVariant=String(data.variant);
  const titlePrefix="FlagPilot verify events · provision-"+provisionRunId+" · experiment-"+experimentId+
   " · start-"+startRunId+" · variant-";
  const title=titlePrefix+expectedVariant;
  const runs=runData.workflow_runs||[];
  const verificationRuns=runs.filter(run=>run.path===".github/workflows/verify-experiment-results.yml"&&
   run.head_branch==="main"&&typeof run.display_title==="string"&&run.display_title.startsWith(titlePrefix))
   .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  const activeVerification=verificationRuns.find(run=>run.status!=="completed");
  if(activeVerification){
   const activeVariant=activeVerification.display_title.slice(titlePrefix.length);
   if(activeVariant===expectedVariant){
    const existingCreatedAt=Date.parse(activeVerification.created_at);
    lastEventVerificationRequest={provisionRunId,experimentId:String(experimentId),startRunId,expectedVariant,requestedAt:Number.isFinite(existingCreatedAt)?existingCreatedAt:Date.now()};
    respond("pending","Warehouse verification is already running in GitHub Actions Run #"+(activeVerification.run_number||activeVerification.id)+". FlagPilot is monitoring its result.");
    startMonitoring();
   }else{
    respond("pending","Warehouse verification for the "+activeVariant+" variation is already running for this experiment. The five-minute Flagsmith refresh cooldown is shared across control and treatment.");
   }
   return;
  }
  const recentVerification=verificationRuns[0];
  if(recentVerification&&Number.isFinite(Date.parse(recentVerification.created_at))&&Date.now()-Date.parse(recentVerification.created_at)<5*60*1000){
   const remaining=Math.ceil((5*60*1000-(Date.now()-Date.parse(recentVerification.created_at)))/1000);
   const recentVariant=recentVerification.display_title.slice(titlePrefix.length);
   respond("pending","A warehouse refresh was already completed for the "+recentVariant+" variation of this experiment less than five minutes ago. Flagsmith limits refreshes per experiment across both variants; wait about "+remaining+" seconds before checking again.");
   return;
  }
  const cooldownKey=warehouseVerificationCooldownKey(provisionRunId,experimentId,startRunId);
  const lastRequestedAt=Number(sessionStorage.getItem(cooldownKey)||0);
  if(lastRequestedAt&&Date.now()-lastRequestedAt<5*60*1000){
   const remaining=Math.ceil((5*60*1000-(Date.now()-lastRequestedAt))/1000);
   respond("pending","A warehouse refresh was already requested for this experiment. Flagsmith enforces a five-minute cooldown across control and treatment; wait about "+remaining+" seconds before requesting another check.");
   return;
  }
  await gh("/repos/"+REPO+"/actions/workflows/verify-experiment-results.yml/dispatches",{
   method:"POST",
   body:JSON.stringify({ref:"main",inputs:{provision_run_id:provisionRunId,experiment_id:String(experimentId),start_run_id:startRunId,expected_variant:expectedVariant}})
  });
  const requestedAt=Date.now();
  sessionStorage.setItem(cooldownKey,String(requestedAt));
  lastEventVerificationRequest={provisionRunId,experimentId:String(experimentId),startRunId,expectedVariant,requestedAt};
  const button=$("verify-event-delivery"),notice=$("event-verification-notice");
  if(button){button.disabled=true;button.textContent="Verification submitted";}
  if(notice)notice.textContent="Recheck Flagsmith triggered warehouse verification for the "+expectedVariant+" variation. GitHub Actions is refreshing the exact metric results.";
  respond("submitted","Warehouse verification was submitted for experiment #"+experimentId+" ("+expectedVariant+"). See Runs & approvals for the result.");
  startMonitoring();
  await refresh();
 }catch(error){
  respond("rejected","Warehouse verification was not submitted: "+(error instanceof Error?error.message:String(error)));
 }finally{
  embeddedVerificationBusy=false;
 }
}
window.addEventListener("message",event=>{void handleEmbeddedWarehouseVerification(event);});
function updateEvidence(runs,startRuns){
 const box=$("latest-evidence");if(!box)return;
 latestStartRuns=startRuns;
 const ci=runs.filter(run=>run.path===".github/workflows/ci.yml"&&run.head_branch==="main").sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
 const deploy=runs.filter(run=>run.path===".github/workflows/deploy-demo.yml"&&run.head_branch==="main").sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
 const provisionRunId=String(latestProvisioning?.run?.id||"");
 const experimentId=String(latestProvisioning?.artifact?.result?.experiment?.id||"");
 const matchingStartRuns=startRuns;
 const started=matchingStartRuns.filter(run=>run.status==="completed"&&run.conclusion==="success").sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
 const pending=matchingStartRuns.find(run=>run.status!=="completed");
 const selectedVariant=String($("verify-expected-variant")?.value||"any");
 const verifyTitle="FlagPilot verify events · provision-"+provisionRunId+" · experiment-"+experimentId+" · start-"+String(started?.id||"");
 const verifyRuns=runs.filter(run=>run.path===".github/workflows/verify-experiment-results.yml"&&run.head_branch==="main"&&Boolean(started)&&(String(run.display_title||"")===verifyTitle+" · variant-"+selectedVariant||(selectedVariant==="any"&&String(run.display_title||"")===verifyTitle)))
  .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const verificationCandidate=verifyRuns[0]||null;
 const requestMatches=lastEventVerificationRequest&&lastEventVerificationRequest.provisionRunId===provisionRunId&&lastEventVerificationRequest.experimentId===experimentId&&started&&lastEventVerificationRequest.startRunId===String(started.id)&&lastEventVerificationRequest.expectedVariant===selectedVariant;
 const newRunAfterRequest=Boolean(requestMatches&&verificationCandidate&&Date.parse(verificationCandidate.created_at)>=lastEventVerificationRequest.requestedAt);
 if(newRunAfterRequest)lastEventVerificationRequest=null;
 const waitingForVerificationRun=Boolean(requestMatches&&!newRunAfterRequest);
 const verification=waitingForVerificationRun?null:verificationCandidate;
 const evidence={
  selectedVariant,
  ci:ci?{id:ci.id,conclusion:ci.conclusion,sha:ci.head_sha}:null,
  deploy:deploy?{id:deploy.id,conclusion:deploy.conclusion}:null,
  provision:latestProvisioning?{run:latestProvisioning.run?.id,experiment:experimentId,feature:latestProvisioning.artifact?.result?.feature?.id,metric:latestProvisioning.artifact?.result?.metric?.id}:null,
  start:started?{id:started.id,run:started.run_number}:null,
  pending:pending?{id:pending.id,run:pending.run_number}:null,
  verification:verification?{id:verification.id,status:verification.status,conclusion:verification.conclusion}:null,
  waitingForVerificationRun
 };
 const signature=JSON.stringify(evidence);if(signature===lastEvidenceSignature)return;lastEvidenceSignature=signature;
 const row=(label,value)=>"<div class='evidence-row'><span>"+esc(label)+"</span><b>"+esc(value)+"</b></div>";
 const rows=[];
 rows.push(row("Main CI",ci?(ci.conclusion==="success"?"Passed · Run #"+ci.run_number:""+(ci.conclusion||ci.status)+" · Run #"+ci.run_number):"No run found"));
 rows.push(row("Pages deployment",deploy?(deploy.conclusion==="success"?"Published · Run #"+deploy.run_number:""+(deploy.conclusion||deploy.status)+" · Run #"+deploy.run_number):"No run found"));
 rows.push(row("Flagsmith provisioning",latestProvisioning?"Verified · Run #"+latestProvisioning.run.id:"Not yet verified"));
 if(latestProvisioning)rows.push(row("Experiment / Feature / Metric","#"+latestProvisioning.artifact.result.experiment.id+" / #"+latestProvisioning.artifact.result.feature.id+" / #"+latestProvisioning.artifact.result.metric.id));
 rows.push(row("Experiment start",started?"Running verified · Run #"+started.run_number:pending?"Awaiting start approval · Run #"+pending.run_number:"Not started"));
 const selectedVariantLabel=selectedVariant==="treatment"?"Treatment":selectedVariant==="control"?"Control":"Any variant";
 const delivery=verification?(verification.status==="completed"&&verification.conclusion==="success"?"Verified for "+selectedVariantLabel+" against Flagsmith warehouse results · Run #"+verification.run_number:verification.status==="completed"?"Not verified for "+selectedVariantLabel+" · "+verification.conclusion+" · Run #"+verification.run_number:"Verification "+verification.status+" · Run #"+verification.run_number):"Not yet verified for "+selectedVariantLabel+" — send one conversion from an enrolled visitor, then verify";
 rows.push(row("Conversion delivery",delivery));
 box.innerHTML=rows.join("");
 const notice=$("event-verification-notice"),button=$("verify-event-delivery");
 if(notice&&button){
  if(!latestProvisioning||!started){button.disabled=true;notice.textContent="Available after this provisioning result has a successful, matching experiment start.";return;}
  const inProgress=verification&&verification.status!=="completed";
  const alreadyVerified=verification?.status==="completed"&&verification.conclusion==="success";
  button.disabled=Boolean(waitingForVerificationRun)||Boolean(inProgress)||!token;
  button.textContent=waitingForVerificationRun?"Waiting for verification run…":inProgress?"Variant verification running…":alreadyVerified?"Verify "+selectedVariantLabel.toLowerCase()+" again":(selectedVariant==="any"?"Verify exact event delivery":"Verify "+selectedVariantLabel.toLowerCase()+" conversion");
  notice.textContent=waitingForVerificationRun
   ?"FlagPilot has submitted the "+selectedVariantLabel.toLowerCase()+" check and is waiting for its result."
   :verification?.status==="completed"&&verification.conclusion==="success"
    ?"Previous check verified: fresh Flagsmith warehouse results contain a post-exposure conversion for "+selectedVariantLabel.toLowerCase()+". You can run this check again after testing more enrolled visitors; the summary reports the latest cumulative counts."
    :verification?.status==="completed"
     ?"The "+selectedVariantLabel.toLowerCase()+" check did not pass ("+verification.conclusion+"). Review the result, allow ingestion/cooldown, and only retry with a new enrolled visitor if needed."
     :inProgress?"FlagPilot is checking the exact metric and "+selectedVariantLabel.toLowerCase()+" conversion in Run #"+verification.run_number+"."
     :"After sending one conversion from an enrolled "+selectedVariantLabel.toLowerCase()+" visitor, allow about a minute for warehouse ingestion and run this check.";
 }
}
function relevantStartRuns(runs){
 const experimentId=String(latestProvisioning?.artifact?.result?.experiment?.id||"");
 const provisionRunId=String(latestProvisioning?.run?.id||"");
 if(!experimentId||!provisionRunId)return [];
 const expectedTitle="FlagPilot start · provision-"+provisionRunId+" · experiment-"+experimentId;
 const legacyTitle="FlagPilot · Start verified experiment (second approval)";
 const since=Date.parse(latestProvisioning?.artifact?.createdAt||latestProvisioning?.run?.publishedAt||"");
 return runs.filter(run=>{
  if(run.path!==".github/workflows/start-experiment.yml")return false;
  const title=String(run.display_title||"");
  if(title===expectedTitle)return true;
  // Legacy runs are candidates only; the verification workflow proves their artifact identity byte-for-byte.
  return title===legacyTitle&&Number.isFinite(since)&&Date.parse(run.created_at)>=since;
 }).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
}
function updateTimeline(startRuns){
 const successfulRuns=startRuns.filter(run=>run.status==="completed"&&run.conclusion==="success");
 const success=successfulRuns.at(-1)||null;
 const pendingRuns=startRuns.filter(run=>run.status!=="completed");
 const pending=pendingRuns.at(-1)||null;
 const approval=$("stage-start-approval"),result=$("stage-start-result");
 const set=(node,cls,title,detail,status)=>{
  if(!node)return;node.className=cls;node.querySelector("b").textContent=title;node.querySelector("small").textContent=detail;node.querySelector("span").textContent=status;
 };
 if(success){
  set(approval,"done","Second approval accepted","GitHub completed the protected flagsmith-start deployment (Run #"+success.run_number+").","Complete");
  set(result,"done","Experiment running","Flagsmith's live read-back confirmed experiment #"+(latestProvisioning?.artifact?.result?.experiment?.id||"")+" is running.","Running");
 }else if(pending){
  set(approval,"wait","Second approval to start","Protected flagsmith-start approval is waiting on Run #"+pending.run_number+".","Awaiting");
  set(result,"","Start & verify running status","The workflow has not completed the live start check yet.","Pending");
 }else{
  set(approval,"wait","Second approval to start","Request the start approval after confirming the Development SDK response.","Ready");
  set(result,"","Start & verify running status","Awaiting the protected start workflow and Flagsmith running-state read-back.","Pending");
 }
 return {success,pending};
}
function updateStartFormState(startRuns){
 const button=$("start-form").querySelector("button[type=submit]");
 const notice=$("start-notice");
 if(!button)return;
 if(!latestProvisioning||!provisioningFresh){
  button.disabled=true;
  button.textContent=latestProvisioning?"Waiting for current provisioning":"Waiting for verified provisioning";
  if(latestProvisioning)notice.textContent="The last verified provisioning result is display-only because the latest artifact could not be refreshed. A fresh artifact fetch is required before starting an experiment.";
  return;
 }
 const {success,pending}=updateTimeline(startRuns);
 if(success){
  const duplicate=pending&&Date.parse(pending.created_at)>Date.parse(success.created_at)?pending:null;
  button.disabled=true;button.textContent="Experiment already running";
  notice.textContent="Experiment #"+latestProvisioning.artifact.result.experiment.id+" was successfully started by Run #"+success.run_number+". Do not submit another start request."+(duplicate?" Duplicate Run #"+duplicate.run_number+" is still waiting for flagsmith-start approval; cancel that duplicate instead of approving it.":"");
  return;
 }
 if(pending){
  button.disabled=true;button.textContent="Start request already submitted";
  notice.textContent="A start request (Run #"+pending.run_number+") is already active. Wait for its protected approval and completion; do not submit another request.";
  return;
 }
 const key="flagpilot-start-request:"+latestProvisioning.run.id+":"+latestProvisioning.artifact.result.experiment.id;
 const requestedAt=Number(sessionStorage.getItem(key)||0);
 if(requestedAt&&Date.now()-requestedAt<5*60*1000){
  button.disabled=true;button.textContent="Start request submitted";
  notice.textContent="Start request submitted. Waiting for GitHub to register its workflow run. Refreshing this page will not submit another request.";
  return;
 }
 if(requestedAt)sessionStorage.removeItem(key);
 button.disabled=false;button.textContent="Request protected start approval";
}
async function updatePromotionRequestStatus(runs){
 const reviewRunId=sessionStorage.getItem("flagpilot-promotion-review-run-id");
 if(!reviewRunId)return;
 const notice=$("promote-notice");
 const expectedTitle="FlagPilot PR promotion · review-run #"+reviewRunId;
 const run=runs.filter(item=>item.path===".github/workflows/promote-pr-review.yml"&&item.head_branch==="main"&&String(item.display_title||"")===expectedTitle).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
 if(!run){notice.textContent="PR promotion for review Run #"+reviewRunId+" was accepted. Waiting for GitHub Actions to register the matching workflow run…";return;}
 const label="Run #"+String(run.run_number||run.id);
 if(run.status!=="completed"){notice.textContent="PR promotion "+label+" is "+run.status+". FlagPilot is monitoring source verification, protected creation approval and resource read-back.";return;}
 if(run.conclusion==="success"){notice.textContent="PR promotion "+label+" completed successfully. The validated proposal and verified Flagsmith resource IDs have been published.";return;}
 let failure="Workflow conclusion: "+String(run.conclusion||"unknown");
 try{
  const data=await gh("/repos/"+REPO+"/actions/runs/"+run.id+"/jobs?per_page=30");
  const failedJob=(data.jobs||[]).find(job=>job.conclusion==="failure"||job.conclusion==="cancelled");
  if(failedJob){const step=(failedJob.steps||[]).find(item=>item.conclusion==="failure");failure=failedJob.name+(step?" · "+step.name:" · "+String(failedJob.conclusion));}
 }catch(error){failure+=" · Could not retrieve job details: "+error.message;}
 notice.textContent="PR promotion "+label+" failed: "+failure+". Open the run log: "+run.html_url+". Check whether the protected create job reached the resource-writing step before retrying; do not assume a failed workflow created no resources.";
}
async function updatePlanRequestStatus(runs){
 const requestId=sessionStorage.getItem("flagpilot-plan-request-id");
 if(!requestId||sessionStorage.getItem("flagpilot-promotion-review-run-id"))return;
 const notice=$("notice");
 const candidates=runs.filter(run=>run.path===".github/workflows/plan-and-create.yml"&&run.head_branch==="main"&&String(run.display_title||"").includes(requestId)).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const run=candidates[0];
 if(!run){notice.textContent="Experiment request "+requestId+" was accepted. Waiting for GitHub Actions to register the matching run…";return;}
 const label="Run #"+String(run.run_number||run.id);
 if(run.status!=="completed"){notice.textContent="Experiment request "+label+" is "+run.status+". FlagPilot is monitoring the Gemini proposal and protected provisioning flow.";return;}
 if(run.conclusion==="success"){notice.textContent="Experiment workflow "+label+" completed successfully. The matching proposal and latest verified provisioning result are being refreshed.";return;}
 let failure="Workflow conclusion: "+String(run.conclusion||"unknown");
 try{
  const data=await gh("/repos/"+REPO+"/actions/runs/"+run.id+"/jobs?per_page=30");
  const failedJob=(data.jobs||[]).find(job=>job.conclusion==="failure"||job.conclusion==="cancelled");
  if(failedJob){const step=(failedJob.steps||[]).find(item=>item.conclusion==="failure");failure=failedJob.name+(step?" · "+step.name:" · "+String(failedJob.conclusion));}
 }catch(error){failure+=" · Could not retrieve job details: "+error.message;}
 notice.textContent="Experiment request "+label+" failed: "+failure+". Open the run log: "+run.html_url+". A failed request does not modify Flagsmith unless the protected provisioning job was approved and its creation step completed.";
}
async function updatePrRequestStatus(runs){
 const requestId=sessionStorage.getItem("flagpilot-review-request-id");
 if(!requestId)return;
 const notice=$("pr-notice");
 const candidates=runs.filter(run=>run.path===".github/workflows/review-pull-request.yml"&&run.head_branch==="main"&&String(run.display_title||"").includes(requestId)).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const run=candidates[0];
 if(!run){notice.textContent="PR review request "+requestId+" was accepted. Waiting for GitHub Actions to register the matching run…";return;}
 const runLabel="Run #"+String(run.run_number||run.id);
 if(run.status!=="completed"){notice.textContent="PR review "+runLabel+" is "+run.status+". FlagPilot is monitoring Gemini's review and report publication.";return;}
 if(run.conclusion==="success"){notice.textContent="PR review "+runLabel+" completed successfully. Loading the report for this exact request.";return;}
 let failure="Workflow conclusion: "+String(run.conclusion||"unknown");
 try{
  const data=await gh("/repos/"+REPO+"/actions/runs/"+run.id+"/jobs?per_page=30");
  const failedJob=(data.jobs||[]).find(job=>job.conclusion==="failure"||job.conclusion==="cancelled");
  if(failedJob){
   const step=(failedJob.steps||[]).find(item=>item.conclusion==="failure");
   failure=failedJob.name+(step?" · "+step.name:"")+(step?"":" · "+String(failedJob.conclusion));
  }
 }catch(error){failure+=" · Could not retrieve job details: "+error.message;}
 notice.textContent="PR review "+runLabel+" failed: "+failure+". Open the run log: "+run.html_url+". For an external public PR, configure PUBLIC_GITHUB_TOKEN as a fine-grained read-only token in the github-pages Environment, then submit a fresh review.";
}
async function refresh(){
 if(refreshBusy||!token)return;
 refreshBusy=true;
 try{
  const data=await gh("/repos/"+REPO+"/actions/runs?branch=main&per_page=50");
  const allowed=new Set([".github/workflows/ci.yml",".github/workflows/review-pull-request.yml",".github/workflows/promote-pr-review.yml",".github/workflows/plan-and-create.yml",".github/workflows/start-experiment.yml",".github/workflows/plan-only.yml",".github/workflows/setup-flagsmith.yml",".github/workflows/deploy-demo.yml",".github/workflows/verify-experiment-results.yml"]);
  const runs=(data.workflow_runs||[]).filter(run=>allowed.has(run.path)&&run.head_branch==="main");
  const visibleRuns=runs.slice(0,15);
  await Promise.all([updatePrRequestStatus(runs),updatePlanRequestStatus(runs),updatePromotionRequestStatus(runs)]);
  await Promise.all([loadReport(),loadProposal(),loadProvisioning()]);
  await updateCreationTimeline(runs);
  const startRuns=relevantStartRuns(runs);latestStartRuns=startRuns;
  const {success:successfulStart}=updateTimeline(startRuns);
  const pendingStart=startRuns.find(run=>run.status!=="completed");
  const duplicateStart=successfulStart&&pendingStart&&Date.parse(pendingStart.created_at)>Date.parse(successfulStart.created_at)?pendingStart:null;
  const cards=await Promise.all(visibleRuns.map(async run=>{
   let pending=[],jobText="";
   if(run.status!=="completed"){
    try{pending=await gh("/repos/"+REPO+"/actions/runs/"+run.id+"/pending_deployments");if(!Array.isArray(pending))pending=[];}
    catch(error){jobText="Approval status unavailable: "+error.message;}
    try{const jobs=await gh("/repos/"+REPO+"/actions/runs/"+run.id+"/jobs?per_page=20");const current=(jobs.jobs||[]).find(job=>job.status==="in_progress"||job.status==="queued"||job.status==="waiting");if(current)jobText=current.name+" · "+current.status;}
    catch(error){if(!jobText)jobText="Workflow is running";}
   }
   const label=run.path.includes("/ci.yml")?"Main CI":run.path.includes("review-pull-request")?"AI engineering review":run.path.includes("promote-pr-review")?"PR promotion · Create draft":run.path.includes("verify-experiment-results")?"Conversion verification · "+(String(run.display_title||"").includes("variant-treatment")?"Treatment":String(run.display_title||"").includes("variant-control")?"Control":"Overall"):run.path.includes("start-experiment")?"Start verified experiment":run.path.includes("plan-and-create")?"Plan and create experiment":run.path.includes("plan-only")?"Generate AI proposal":run.path.includes("setup-flagsmith")?"Set up Flagsmith":"Deploy FlagPilot console";
   const duplicate=duplicateStart&&run.id===duplicateStart.id;
   const state=duplicate?"Duplicate request · earlier start succeeded":run.status==="completed"?(run.conclusion==="success"?"Completed successfully":"Completed · "+String(run.conclusion||"unknown")):pending.length?"Waiting for protected approval":run.status;
   const approvals=pending.map(item=>{
    const env=item.environment||{},name=String(env.name||""),id=Number(env.id);
    if(!["flagsmith-create","flagsmith-start"].includes(name)||!Number.isSafeInteger(id))return "<p class='workflow-error'>Protected deployment pending; unsupported environment.</p>";
    if(duplicate&&name==="flagsmith-start")return "<div class='approval-inline duplicate-warning'><b>Duplicate start request</b><p>An earlier start run already verified this experiment as running. Do not approve this second request. Cancel the duplicate workflow.</p></div>";
    if(name==="flagsmith-start"&&!latestProvisioning)return "<div class='approval-inline duplicate-warning'><b>Approval blocked · provisioning evidence unavailable</b><p>FlagPilot cannot verify which experiment this start request targets. Do not approve it. Restore or republish the verified provisioning result, then refresh this page.</p></div>";
    if(item.current_user_can_approve===true)return "<div class='approval-inline'><b>Approval required · "+esc(name)+"</b><p>This button submits a real GitHub Environment approval; it does not bypass protection.</p><button class='button primary' data-approve-run='"+esc(run.id)+"' data-environment-id='"+esc(id)+"' data-environment-name='"+esc(name)+"'>Approve "+esc(name)+"</button></div>";
    return "<div class='approval-inline'><b>Waiting for an eligible reviewer · "+esc(name)+"</b></div>";
   }).join("");
   return "<article class='workflow-card'><div class='workflow-card-head'><b>"+esc(label)+"</b><span class='workflow-state "+(run.conclusion==="success"?"ok":run.status==="completed"?"bad":duplicate?"wait":"running")+"'>"+esc(state)+"</span></div><small>Run #"+esc(run.run_number||run.id)+" · "+esc(new Date(run.created_at).toLocaleString())+"</small>"+(jobText?"<p class='workflow-current'>"+esc(jobText)+"</p>":"")+approvals+"</article>";
  }));
  const markup=cards.join("")||"No FlagPilot workflow activity found. Submit a PR analysis or experiment request above; progress will appear here.";
  if(markup!==lastLiveMarkup){live.innerHTML=markup;lastLiveMarkup=markup;}
  updateStartFormState(startRuns);
  updateEvidence(runs,startRuns);
  if(successfulStart&&successfulStart.id!==lastSuccessfulStartNotified){
   lastSuccessfulStartNotified=successfulStart.id;
   const frame=$("live-demo-frame");
   frame?.contentWindow?.postMessage({type:"flagpilot-refresh-demo"},window.location.origin);
  }
 }catch(error){
  const feedback=$("live-feedback");
  if(feedback)feedback.textContent="Refresh failed: "+error.message;
  else live.textContent="Refresh failed: "+error.message;
 }finally{refreshBusy=false;}
}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&token)startMonitoring();else if(document.visibilityState==="hidden")stopMonitoring();});
live.addEventListener("click",async event=>{
 const button=event.target.closest("[data-approve-run]");
 if(!button)return;
 const name=button.dataset.environmentName;
 if(!["flagsmith-create","flagsmith-start"].includes(name)){liveFeedback.textContent="Only FlagPilot's protected creation and start environments can be approved here.";return;}
 button.disabled=true;button.textContent="Approving…";liveFeedback.textContent="Submitting the real GitHub Environment approval…";
 try{
  await gh("/repos/"+REPO+"/actions/runs/"+button.dataset.approveRun+"/pending_deployments",{method:"POST",body:JSON.stringify({environment_ids:[Number(button.dataset.environmentId)],state:"approved",comment:"Approved in FlagPilot after reviewing the experiment proposal and target configuration."})});
  liveFeedback.textContent="GitHub accepted the approval request. Waiting for the protected workflow to continue.";
  lastLiveMarkup="";
  await refresh();
 }catch(error){
  button.disabled=false;button.textContent="Approve "+name;
  liveFeedback.textContent="Approval failed: "+error.message+". Check Actions read/write and Deployments write permissions, and confirm this account is an eligible environment reviewer.";
 }
});
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}$("pr-form").addEventListener("submit",async e=>{e.preventDefault();const value=$("pr-url").value.trim();if(!token){$("pr-notice").textContent="Connect GitHub first. The PR review request has not been sent.";return}const b=$("pr-form").querySelector("button");b.disabled=true;b.textContent="Submitting PR for analysis…";const requestedAt=Date.now(),requestId=crypto.randomUUID();sessionStorage.removeItem("flagpilot-promotion-review-run-id");sessionStorage.setItem("flagpilot-review-requested-at",String(requestedAt));sessionStorage.setItem("flagpilot-review-requested-url",value.replace(/\/+$/,""));sessionStorage.setItem("flagpilot-review-request-id",requestId);latestReport=null;lastReportSignature=null;updatePromotionAvailability({eligible:false,reasons:["Waiting for the newly requested PR review"]});try{await gh("/repos/"+REPO+"/actions/workflows/review-pull-request.yml/dispatches",{method:"POST",body:JSON.stringify({ref:"main",inputs:{pull_request_url:value,request_id:requestId}})});$("pr-notice").textContent="PR analysis request "+requestId+" accepted. FlagPilot is waiting for the matching GitHub Actions run and report.";startMonitoring();await refresh()}catch(err){sessionStorage.removeItem("flagpilot-review-requested-at");sessionStorage.removeItem("flagpilot-review-requested-url");sessionStorage.removeItem("flagpilot-review-request-id");$("pr-notice").textContent=err.message}finally{b.disabled=false;b.textContent="✦ Analyse this PR"}});request.addEventListener("input",()=>count.textContent=request.value.length+" / 2000");count.textContent=request.value.length+" / 2000";form.addEventListener("submit",async e=>{e.preventDefault();if(!token){notice.textContent="Connect GitHub first. Your request has not been sent.";return}const b=form.querySelector("button"),requestId=crypto.randomUUID();sessionStorage.removeItem("flagpilot-promotion-review-run-id");b.disabled=true;b.textContent="Submitting…";sessionStorage.setItem("flagpilot-plan-request-id",requestId);lastProposalSignature=null;try{await gh("/repos/"+REPO+"/actions/workflows/plan-and-create.yml/dispatches",{method:"POST",body:JSON.stringify({ref:"main",inputs:{experiment_request:request.value.trim(),request_id:requestId}})});notice.textContent="Experiment request "+requestId+" submitted. FlagPilot is waiting for its matching proposal and protected flagsmith-create approval.";startMonitoring();await refresh()}catch(err){sessionStorage.removeItem("flagpilot-plan-request-id");notice.textContent=err.message}finally{b.disabled=false;b.textContent="✦ Generate AI proposal"}});$("promote-form").addEventListener("submit",async e=>{e.preventDefault();if(!token){$("promote-notice").textContent="Connect GitHub first. No workflow was submitted.";return}const eligibility=getPromotionEligibility(latestReport);if(!eligibility.eligible){updatePromotionAvailability(eligibility);$("promote-notice").textContent="No workflow was submitted because this PR review is not eligible for promotion.";return}if(!$("promotion-confirm").checked){$("promote-notice").textContent="Confirm that you reviewed the PR report and authorise draft creation.";return}const report=latestReport,review=report.review,metric=review.metric;const runId=$("review-run-id").value.trim(),rollout=$("promote-rollout").value,days=$("promote-days").value;sessionStorage.setItem("flagpilot-promotion-review-run-id",runId);if(!/^[1-9][0-9]*$/.test(runId)||Number(rollout)<1||Number(rollout)>100||Number(days)<1||Number(days)>90){$("promote-notice").textContent="Enter a valid run ID, rollout from 1–100%, and measurement window from 1–90 days.";return}const b=$("promote-form").querySelector("button");b.disabled=true;b.textContent="Submitting protected promotion request…";try{await gh("/repos/"+REPO+"/actions/workflows/promote-pr-review.yml/dispatches",{method:"POST",body:JSON.stringify({ref:"main",inputs:{review_run_id:runId,rollout_percentage:rollout,timeframe_days:days,confirm_provision:"true"}})});$("promote-notice").textContent="Draft-creation request submitted. FlagPilot is monitoring review verification and will show the protected flagsmith-create approval here. No experiment has been started.";startMonitoring();await refresh()}catch(err){sessionStorage.removeItem("flagpilot-promotion-review-run-id");$("promote-notice").textContent="Promotion request failed: "+err.message}finally{b.disabled=false;b.textContent="Request protected Flagsmith draft creation"}});$("verify-event-delivery").addEventListener("click",async()=>{
 const notice=$("event-verification-notice"),button=$("verify-event-delivery");
 if(!token){notice.textContent="Connect GitHub first. No verification workflow was submitted.";return;}
 if(!latestProvisioning){notice.textContent="No verified provisioning artifact is available.";return;}
 const provisionRunId=String(latestProvisioning.run.id),experimentId=String(latestProvisioning.artifact.result.experiment.id);
 const successfulStart=latestStartRuns.filter(run=>run.status==="completed"&&run.conclusion==="success").sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
 if(!successfulStart){notice.textContent="No successful start run matching this provisioning record is available. No verification was submitted.";return;}
 const startRunId=String(successfulStart.id);
 if(!/^[1-9][0-9]*$/.test(provisionRunId)||!/^[1-9][0-9]*$/.test(experimentId)||!/^[1-9][0-9]*$/.test(startRunId)){notice.textContent="The provisioning, experiment or start run ID is invalid.";return;}
 const expectedVariant=String($("verify-expected-variant")?.value||"any");
 const title="FlagPilot verify events · provision-"+provisionRunId+" · experiment-"+experimentId+" · start-"+startRunId+" · variant-"+expectedVariant;
 button.disabled=true;button.textContent="Checking verification requests…";
 try{
  const existing=await gh("/repos/"+REPO+"/actions/runs?branch=main&per_page=100");
  const same=(existing.workflow_runs||[]).find(run=>run.path===".github/workflows/verify-experiment-results.yml"&&run.display_title===title&&run.status!=="completed");
  if(same){notice.textContent="Verification is already active in Run #"+same.run_number+".";return;}
  await gh("/repos/"+REPO+"/actions/workflows/verify-experiment-results.yml/dispatches",{method:"POST",body:JSON.stringify({ref:"main",inputs:{provision_run_id:provisionRunId,experiment_id:experimentId,start_run_id:startRunId,expected_variant:expectedVariant}})});
  const requestedAt=Date.now();
  sessionStorage.setItem(warehouseVerificationCooldownKey(provisionRunId,experimentId,startRunId),String(requestedAt));
  lastEventVerificationRequest={provisionRunId,experimentId,startRunId,expectedVariant,requestedAt};
  notice.textContent="The "+(expectedVariant==="any"?"overall":expectedVariant)+" conversion verification was submitted. FlagPilot will check fresh warehouse results and require a post-exposure conversion in the selected variant.";
  button.textContent="Verification submitted";
  startMonitoring();await refresh();
 }catch(error){lastEventVerificationRequest=null;notice.textContent="Verification request failed: "+error.message;button.disabled=false;button.textContent="Verify exact event delivery";}
});
$("verify-expected-variant").addEventListener("change",async()=>{lastEvidenceSignature=null;await refresh();});
$("refresh").addEventListener("click",async()=>{const button=$("refresh"),label=button.textContent;button.disabled=true;button.textContent="Refreshing…";try{await refresh();}finally{button.disabled=false;button.textContent=label;}});$("start-form").addEventListener("submit",async e=>{
 e.preventDefault();
 const startNotice=$("start-notice"),button=$("start-form").querySelector("button[type=submit]");
 if(!token){startNotice.textContent="Connect GitHub before requesting experiment start. No workflow was submitted.";return;}
 if(!latestProvisioning){startNotice.textContent="No verified provisioning result is available. No workflow was submitted.";return;}
 if(!provisioningFresh){startNotice.textContent="Cannot request experiment start because the latest provisioning artifact has not been freshly verified. No workflow was submitted.";return;}
 if(!$("demo-verified").checked){startNotice.textContent="Confirm the Development SDK connection and expected feature response before requesting start. Exposure and conversion delivery must be verified after the workflow reports that the experiment is running.";return;}
 const provisionRunId=$("provision-run-id").value.trim(),experimentId=$("start-experiment-id").value.trim();
 if(!/^[1-9][0-9]*$/.test(provisionRunId)||!/^[1-9][0-9]*$/.test(experimentId)){startNotice.textContent="The verified provisioning run and experiment IDs are incomplete. No workflow was submitted.";return;}
 const requestKey="flagpilot-start-request:"+provisionRunId+":"+experimentId;
 const requestedAt=Number(sessionStorage.getItem(requestKey)||0);
 if(requestedAt&&Date.now()-requestedAt<5*60*1000){startNotice.textContent="A start request was already submitted for this provisioning result. FlagPilot will not submit a duplicate.";return;}
 button.disabled=true;button.textContent="Checking existing start requests…";startNotice.textContent="Checking GitHub for an existing start request before dispatch…";
 let submitted=false;
 try{
  const data=await gh("/repos/"+REPO+"/actions/runs?branch=main&per_page=100");
  const since=Date.parse(latestProvisioning.artifact.createdAt||latestProvisioning.run.publishedAt||"");
  const expectedTitle="FlagPilot start · provision-"+provisionRunId+" · experiment-"+experimentId;
  const existing=(data.workflow_runs||[]).filter(run=>run.path===".github/workflows/start-experiment.yml"&&run.head_branch==="main"&&(String(run.display_title||"")===expectedTitle||(!String(run.display_title||"").startsWith("FlagPilot start · provision-")&&Number.isFinite(since)&&Date.parse(run.created_at)>=since)));
  const completed=existing.find(run=>run.status==="completed"&&run.conclusion==="success");
  const active=existing.find(run=>run.status!=="completed");
  if(completed){startNotice.textContent="Experiment #"+experimentId+" is already running (verified by start Run #"+completed.run_number+"). No second start request was sent.";button.textContent="Experiment already running";return;}
  if(active){startNotice.textContent="A start request (Run #"+active.run_number+") is already active or waiting for approval. No duplicate was submitted.";button.textContent="Start request already active";return;}
  sessionStorage.setItem(requestKey,String(Date.now()));
  await gh("/repos/"+REPO+"/actions/workflows/start-experiment.yml/dispatches",{method:"POST",body:JSON.stringify({ref:"main",inputs:{provision_run_id:provisionRunId,experiment_id:experimentId,demo_verified:"true"}})});
  submitted=true;button.textContent="Start request submitted";
  startNotice.textContent="Start request submitted. FlagPilot is monitoring the artifact check and will show the protected flagsmith-start approval here. The form will remain locked until this experiment's start result is known.";
  startMonitoring();await refresh();
 }catch(error){
  startNotice.textContent="Start request failed: "+error.message;
  button.textContent="Request protected start approval";
 }finally{
  if(!submitted)button.disabled=false;
 }
});
const connect=document.createElement("button");connect.className="button ghost";connect.textContent=token?"GitHub connected":"Connect GitHub";document.querySelector(".top-actions").prepend(connect);connect.addEventListener("click",()=>{$("token").value="";$("token-dialog").showModal()});$("token-form").addEventListener("submit",async e=>{e.preventDefault();token=$("token").value.trim();try{const me=await gh("/repos/"+REPO);sessionStorage.setItem("flagpilot-gh-token",token);$("token-dialog").close();connect.textContent="GitHub connected";notice.textContent="GitHub connected in this browser tab. FlagPilot can submit workflows, monitor progress and present eligible protected approvals here.";await refresh();startMonitoring()}catch(err){token="";sessionStorage.removeItem("flagpilot-gh-token");notice.textContent="GitHub connection failed: "+err.message}});loadReport();loadProposal();loadProvisioning();if(token){connect.textContent="GitHub connected";refresh();startMonitoring()}})();