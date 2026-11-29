(() => {
 const $=id=>document.getElementById(id),STORAGE_KEY="flagpilot-demo-identity-v1",CONFIG_KEY="flagpilot-demo-config-v1";
 const DEFAULT_DEMO_CONVERSION_EVENT="demo_signup_completed",ATTEMPT_DB="flagpilot-demo-safety",ATTEMPT_STORE="conversion-attempts";
 let identity=localStorage.getItem(STORAGE_KEY)||`fp-demo-${crypto.randomUUID()}`,connected=false,activeConfig=null,sdkInitialised=false,sdkEnvironmentKey=null,sdkIdentity=null,enrolled=false,conversionAttempted=false,conversionFlushed=false,activeExperiment=null,resolvedVariant=null,currentFlagValue="",currentTreatmentValue="",pendingWarehouseRequestId=null,connectionInFlight=false,pendingParentRefresh=false,resumeRefreshBusy=false,lastResumeRefreshAt=0;
 // Persist the first identity immediately so reloads and other tabs reuse the same visitor.
 localStorage.setItem(STORAGE_KEY,identity);
 const text=(id,value)=>{$(id).textContent=value;};
 function connectionMessage(message,state="info"){
  const node=$("connection-feedback"),messageNode=$("connection-feedback-message");
  if(!node||!messageNode)return;
  messageNode.textContent=message;
  node.dataset.state=state;
 }
 function connectionTimestamp(label){
  const node=$("connection-checked-at");
  if(!node)return;
  node.textContent=label+" · "+new Date().toLocaleTimeString();
 }
 function openAttemptDb(){
  return new Promise((resolve,reject)=>{
   if(!window.indexedDB){reject(new Error("This browser does not provide IndexedDB; conversion tracking is disabled to prevent duplicate attempts."));return;}
   let request;
   try{request=window.indexedDB.open(ATTEMPT_DB,1);}catch(error){reject(error);return;}
   request.onupgradeneeded=()=>{
    const db=request.result;
    if(!db.objectStoreNames.contains(ATTEMPT_STORE))db.createObjectStore(ATTEMPT_STORE,{keyPath:"identity"});
   };
   request.onerror=()=>reject(request.error||new Error("Could not open the persistent conversion safety store."));
   request.onblocked=()=>reject(new Error("The persistent conversion safety store is blocked by another tab. Close older FlagPilot tabs and reconnect."));
   request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>db.close();resolve(db);};
  });
 }
 async function readConversionAttempt(eventIdentity){
  const db=await openAttemptDb();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(ATTEMPT_STORE,"readonly"),request=tx.objectStore(ATTEMPT_STORE).get(eventIdentity);
    request.onsuccess=()=>resolve(request.result||null);
    request.onerror=()=>reject(request.error||new Error("Could not read the persistent conversion safety state."));
    tx.onabort=()=>reject(tx.error||new Error("The persistent conversion safety read was aborted."));
   });
  }finally{db.close();}
 }
 async function markConversionAttemptFlushed(eventIdentity){
  const db=await openAttemptDb();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(ATTEMPT_STORE,"readwrite"),store=tx.objectStore(ATTEMPT_STORE),request=store.get(eventIdentity);
    request.onsuccess=()=>{
     if(!request.result){tx.abort();return;}
     store.put({...request.result,sdkFlushedAt:new Date().toISOString()});
    };
    request.onerror=()=>reject(request.error||new Error("Could not read the reserved conversion attempt before recording its SDK flush."));
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error||new Error("Could not persist the successful SDK flush."));
    tx.onabort=()=>reject(tx.error||new Error("The SDK flush confirmation could not be persisted."));
   });
  }finally{db.close();}
 }
 async function reserveConversionAttempt(eventIdentity){
  const db=await openAttemptDb();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(ATTEMPT_STORE,"readwrite"),store=tx.objectStore(ATTEMPT_STORE);
    let reserved=false;
    // A single unique-key add is the atomic reservation. IndexedDB serializes
    // read/write transactions across tabs; a duplicate key is an expected
    // "already reserved" result, not a failed transaction.
    const add=store.add({identity:eventIdentity,attemptedAt:new Date().toISOString()});
    add.onsuccess=()=>{reserved=true;};
    add.onerror=event=>{
     if(add.error?.name==="ConstraintError"){
      event.preventDefault();
      event.stopPropagation();
      return;
     }
    };
    tx.oncomplete=()=>resolve(reserved);
    tx.onerror=()=>reject(tx.error||new Error("Could not reserve this identity's conversion attempt."));
    tx.onabort=()=>reject(tx.error||new Error("The conversion attempt reservation was aborted."));
   });
  }finally{db.close();}
 }
 function readConfig(){return{environmentKey:$("environment-key").value.trim(),featureName:$("feature-name").value.trim(),controlLabel:$("control-label").value.trim(),eventName:$("event-name").value.trim(),treatmentValue:currentTreatmentValue};}
 async function connect(config){
  if(connectionInFlight)return;
  connectionInFlight=true;
  const connectButton=$("connect-form").querySelector("button[type=submit]");
  const isRecheck=sdkInitialised&&sdkIdentity===identity;
  connectButton.disabled=true;
  connectButton.setAttribute("aria-busy","true");
  connectButton.textContent=isRecheck?"Refreshing Flagsmith…":"Connecting to Flagsmith…";
  connectionMessage(isRecheck?"Refreshing the current visitor's Flagsmith flags…":"Connecting to the FlagPilot Development environment…","pending");
  let connectionSucceeded=false;
  try{
  if(!window.flagsmith)throw new Error("Flagsmith SDK did not load. Refresh and try again.");
  if(!config.environmentKey||!config.featureName||!config.controlLabel||!config.eventName)throw new Error("Complete all connection fields.");
  // Flagsmith SDK v12.5.0 sends environmentID as the X-Environment-Key HTTP header.
  // Reject hidden Unicode/control characters locally so XMLHttpRequest cannot throw a ByteString error.
  if(!/^[\x21-\x7E]+$/.test(config.environmentKey))throw new Error("The Environment Key contains whitespace, hidden characters or non-ASCII text. Clear the field and copy the Client-side Environment Key directly from Flagsmith → Development → SDK Keys. Paste only the key, without quotes or labels. The value was not sent.");
  if(config.eventName.startsWith("$")||!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(config.eventName))throw new Error("Event name is invalid or reserved.");
  connected=false;activeConfig=config;$("conversion-button").disabled=true;$("new-visitor").disabled=true;$("connection-error").textContent="";
  text("connection-badge","CONNECTING");$("connection-badge").className="status status-off";text("identity-value",identity);text("result-feature",config.featureName);text("result-value","Loading from Flagsmith…");text("result-exposure","Waiting");text("result-event",config.eventName);
  if(!sdkInitialised){await window.flagsmith.init({environmentID:config.environmentKey,enableEvents:true,onError:sdkError=>{const message=sdkError instanceof Error?sdkError.message:String(sdkError);text("connection-error",message);}});sdkInitialised=true;sdkEnvironmentKey=config.environmentKey;}
  else if(sdkEnvironmentKey!==config.environmentKey)throw new Error("Already connected to a different environment. Refresh before switching.");
  if(sdkIdentity!==identity){
   await window.flagsmith.identify(identity);
   sdkIdentity=identity;
  }else{
   if(typeof window.flagsmith.getFlags!=="function")throw new Error("The loaded Flagsmith SDK does not expose getFlags(); refresh this page to load the supported SDK version.");
   await window.flagsmith.getFlags();
  }
  const flag=window.flagsmith.getExperimentFlag(config.featureName);
  if(!flag)throw new Error(`Flagsmith did not return feature '${config.featureName}'. Check that the Development client-side Environment Key belongs to the provisioned project and that the exact feature exists in this environment.`);
  const value=String(flag.value??"");if(!value)throw new Error("Flagsmith returned an empty variation; no fallback was fabricated.");
  const label=value==="control"?config.controlLabel:value;
  $("conversion-button").textContent=label;
  const candidate=flag.experiment;
  const experiment=candidate&&typeof candidate==="object"&&typeof candidate.id==="number"&&Number.isSafeInteger(candidate.id)&&candidate.id>0&&typeof candidate.name==="string"&&candidate.name.trim().length>0?candidate:null;
  const featureEnabled=flag.enabled===true;
  const hasExperiment=!!experiment;
  const outsideExperiment=hasExperiment&&experiment.inExperiment===false;
  const disabledWhileEnrolled=hasExperiment&&experiment.inExperiment===true&&!featureEnabled;
  enrolled=featureEnabled&&experiment?.inExperiment===true;
  // If durable deduplication state cannot be read, connection fails closed.
  const conversionRecord=enrolled?await readConversionAttempt(identity):null;
  conversionAttempted=Boolean(conversionRecord);
  conversionFlushed=Boolean(conversionRecord?.sdkFlushedAt);
  activeExperiment=experiment;
  currentFlagValue=value;
  resolvedVariant=value==="control"||value===config.controlLabel?"control":config.treatmentValue&&value===config.treatmentValue?"treatment":null;
  text("result-value",value);
  text("result-exposure",outsideExperiment
    ?`Not enrolled · ${experiment.name} (#${experiment.id})`
    :disabledWhileEnrolled
      ?`Experiment reports enrolment, but feature is disabled · ${experiment.name} (#${experiment.id})`
      :enrolled
        ?`Enrolled · ${experiment.name} (#${experiment.id})`
        :hasExperiment
          ?`Experiment assignment not confirmed · ${experiment.name} (#${experiment.id})`
          :!featureEnabled
            ?"Feature disabled · no exposure"
            :"No experiment metadata returned");
  const badgeText=outsideExperiment?"CONNECTED · NOT ENROLLED":disabledWhileEnrolled?"CONNECTED · CONFIGURATION ERROR":!featureEnabled?"CONNECTED · FLAG DISABLED":enrolled?"ENROLLED":hasExperiment?"CONNECTED · NOT ENROLLED":"NO ACTIVE EXPERIMENT";
  text("connection-badge",badgeText);
  $("connection-badge").className=disabledWhileEnrolled?"status status-off":"status status-ready";$("identity-badge").className="status status-ready";
  connected=true;$("conversion-button").disabled=!enrolled||conversionAttempted;$("new-visitor").disabled=!hasExperiment||disabledWhileEnrolled;
  if(outsideExperiment)text("result-event","Not enrolled · no conversion sent");
  else if(disabledWhileEnrolled)text("result-event","Blocked · feature disabled despite experiment enrolment");
  else if(!featureEnabled)text("result-event","Blocked · feature disabled; no conversion sent");
  else if(conversionAttempted)text("result-event",conversionFlushed?"SDK flush completed":"Delivery uncertain · do not retry");
  text("conversion-status",outsideExperiment
    ?`This visitor is outside the ${experiment.name} (#${experiment.id}) experiment cohort. No exposure or conversion was recorded. Generate a new demo visitor to test another identity.`
    :disabledWhileEnrolled
      ?`Flagsmith reports this visitor as enrolled in ${experiment.name} (#${experiment.id}), but also returned enabled=false. No exposure or conversion was sent. Check the live Development feature state and experiment rollout configuration.`
      :!featureEnabled
        ?`Flagsmith returned this feature as disabled and provided no active experiment assignment. Confirm that the client-side Environment Key points to the same Development environment as the running experiment. No exposure or conversion was recorded.`
        :enrolled
          ?conversionAttempted
            ?conversionFlushed?"A synthetic conversion was flushed. Recheck Flagsmith to request warehouse verification; do not resend this identity.":"A conversion attempt is reserved but its SDK flush is unconfirmed. Do not retry this identity."
            :`Loaded '${label}' and confirmed enrolment in ${experiment.name} (#${experiment.id}).`
          :hasExperiment
            ?`Experiment metadata was returned, but this visitor's assignment is not confirmed. No conversion was sent.`
            :`Feature loaded, but Flagsmith returned no experiment metadata. The experiment may not be running in this environment or may not be linked to this feature. No conversion was sent.`);
  localStorage.setItem(CONFIG_KEY,JSON.stringify(config));
  connectionSucceeded=true;
  const connectionText=outsideExperiment
    ?`Connected. ${experiment.name} (#${experiment.id}) is running, but this visitor is outside its rollout. Generate a new demo visitor to test another identity.`
    :disabledWhileEnrolled
      ?`Flagsmith returned inExperiment=true but enabled=false for ${experiment.name} (#${experiment.id}). This is an inconsistent feature response; no conversion was sent.`
      :!featureEnabled
        ?"Connected to Flagsmith, but the feature is disabled and no active experiment metadata was returned. Verify the Development Environment Key and experiment environment."
        :enrolled
          ?conversionAttempted?(conversionFlushed?"Connected and enrolled. A prior conversion flush is recorded; Recheck Flagsmith will request warehouse verification.":"Connected and enrolled, but a previous conversion flush is unconfirmed."):`Connected and enrolled in ${experiment.name} (#${experiment.id}). One synthetic conversion is available for this visitor.`
          :hasExperiment
            ?`Flagsmith returned experiment metadata for ${experiment.name} (#${experiment.id}), but this visitor's assignment is not confirmed. No conversion was sent.`
            :"Feature found, but no active experiment metadata was returned. No conversion was sent.";
  connectionMessage(connectionText,disabledWhileEnrolled?"error":"success");
  connectionTimestamp("Last checked");
  
 }catch(error){
  connectionMessage("Connection failed. See the error details below.","error");
  connectionTimestamp("Last attempt");
  throw error;
 }finally{
  connectionInFlight=false;
  connectButton.disabled=false;
  connectButton.removeAttribute("aria-busy");
  connectButton.textContent=connectionSucceeded?"Recheck Flagsmith":"Retry connection";
  if(pendingParentRefresh&&connected&&document.visibilityState==="visible"){
   pendingParentRefresh=false;
   window.setTimeout(()=>void refreshAfterParentStart(),0);
  }
 }
 }
 async function newVisitor(){identity=`fp-demo-${crypto.randomUUID()}`;localStorage.setItem(STORAGE_KEY,identity);conversionAttempted=false;conversionFlushed=false;activeExperiment=null;resolvedVariant=null;text("identity-value",identity);connected=false;enrolled=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;if(!activeConfig){text("conversion-status","New synthetic visitor created. Connect Flagsmith to evaluate.");return;}try{await connect(activeConfig);}catch(e){text("connection-error",e instanceof Error?e.message:String(e));text("conversion-status","New identity could not be evaluated.");}}
 function requestWarehouseVerification(){
  if(!conversionAttempted){text("conversion-status","Flagsmith refreshed. No warehouse verification was requested because this visitor has not attempted a synthetic conversion.");return;}
  if(!conversionFlushed){text("conversion-status","Flagsmith refreshed, but this visitor’s conversion has no confirmed SDK flush. The one-shot attempt is preserved; automatic warehouse verification is blocked.");return;}
  if(!connected||!enrolled||!activeExperiment||!Number.isSafeInteger(activeExperiment.id)||activeExperiment.id<=0){text("conversion-status","Flagsmith refreshed, but this identity is not confirmed as enrolled in an active experiment. No warehouse workflow was requested.");return;}
  if(resolvedVariant!=="control"&&resolvedVariant!=="treatment"){text("conversion-status","Flagsmith refreshed, but the returned variation does not match the latest approved control/treatment values. No warehouse workflow was requested.");return;}
  if(window.parent===window){text("conversion-status","The SDK refresh succeeded. Open this demo inside the FlagPilot dashboard to request protected warehouse verification.");return;}
  const requestId=crypto.randomUUID();pendingWarehouseRequestId=requestId;
  const button=$("connect-form").querySelector("button[type=submit]");
  button.disabled=true;button.textContent="Requesting warehouse verification…";
  text("conversion-status","Flagsmith refreshed. The prior synthetic conversion was flushed; requesting warehouse verification for the "+resolvedVariant+" variation…");
  window.parent.postMessage({type:"flagpilot-warehouse-verification-request",requestId,experimentId:activeExperiment.id,featureName:activeConfig.featureName,eventName:activeConfig.eventName,variant:resolvedVariant,variationValue:currentFlagValue},window.location.origin);
 }
 $("connect-form").addEventListener("submit",async e=>{
  e.preventDefault();
  const isRecheck=sdkInitialised&&sdkIdentity===identity;
  try{await connect(readConfig());if(isRecheck)requestWarehouseVerification();}
  catch(error){connected=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;text("connection-badge","ERROR");$("connection-badge").className="status status-off";$("connection-error").textContent=error instanceof Error?error.message:String(error);text("result-exposure","Not verified");text("conversion-status","No conversion has been sent.");}
 });
 $("conversion-button").addEventListener("click",async()=>{
  if(!connected||!enrolled||!activeConfig||conversionAttempted)return;
  conversionAttempted=true;$("conversion-button").disabled=true;$("new-visitor").disabled=true;
  const eventIdentity=identity;let reserved=false;
  try{
   // The unique IndexedDB key is reserved atomically before any SDK call; browser tabs share this ledger.
   reserved=await reserveConversionAttempt(eventIdentity);
   if(!reserved){
    text("result-event","Already attempted for this identity");
    text("conversion-status",`A conversion attempt for ${eventIdentity} is already recorded in this browser. No second event was sent. Generate a new synthetic visitor for another test.`);
    return;
   }
   window.flagsmith.trackEvent(activeConfig.eventName,{metadata:{source:"flagpilot_demo",synthetic:true}});
   await window.flagsmith.flushEvents();
   await markConversionAttemptFlushed(eventIdentity);
   conversionFlushed=true;
   text("result-event","SDK flush completed");
   text("conversion-status",`One synthetic conversion attempt '${activeConfig.eventName}' was flushed for ${eventIdentity}. Click Recheck Flagsmith to request warehouse verification; do not retry this identity.`);
  }catch(e){
   if(!reserved){
    text("result-event","Persistent safety reservation failed");
    text("conversion-status",`No conversion was sent for ${eventIdentity} because its persistent one-shot reservation could not be stored: ${e instanceof Error?e.message:String(e)}. Resolve browser storage access before trying again.`);
   }else{
    text("result-event","Delivery uncertain · do not retry");
    text("conversion-status",`The conversion attempt for ${eventIdentity} could not be confirmed: ${e instanceof Error?e.message:String(e)}. The one-shot reservation remains stored because Flagsmith may already have received the event. Create a new synthetic visitor for another test.`);
   }
  }finally{$("new-visitor").disabled=false;}
 });
 $("new-visitor").addEventListener("click",()=>{void newVisitor();});text("identity-value",identity);
 async function refreshAfterParentStart(){
  if(document.visibilityState==="hidden"||!activeConfig||!connected||connectionInFlight){
   pendingParentRefresh=true;
   return;
  }
  pendingParentRefresh=false;
  try{await connect(activeConfig);}
  catch(error){text("connection-error",error instanceof Error?error.message:String(error));}
 }
 async function refreshAfterVisibilityResume(){
  if(document.visibilityState==="hidden"||!activeConfig||!connected||enrolled||connectionInFlight||resumeRefreshBusy)return;
  const now=Date.now();
  if(now-lastResumeRefreshAt<5000)return;
  lastResumeRefreshAt=now;
  resumeRefreshBusy=true;
  try{await connect(activeConfig);}
  catch(error){text("connection-error",error instanceof Error?error.message:String(error));}
  finally{resumeRefreshBusy=false;}
 }
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState!=="visible")return;
  if(pendingParentRefresh)void refreshAfterParentStart();
  else void refreshAfterVisibilityResume();
 });
 window.addEventListener("message",event=>{
  if(event.origin!==window.location.origin||event.source!==window.parent)return;
  if(event.data?.type==="flagpilot-refresh-demo"){void refreshAfterParentStart();return;}
  if(event.data?.type==="flagpilot-warehouse-verification-result"&&typeof event.data.requestId==="string"&&event.data.requestId===pendingWarehouseRequestId){
   pendingWarehouseRequestId=null;
   const button=$("connect-form").querySelector("button[type=submit]");
   button.disabled=false;button.textContent="Recheck Flagsmith";
   text("conversion-status",typeof event.data.message==="string"?event.data.message:event.data.status==="submitted"?"Warehouse verification was submitted. Check Runs & approvals for the result.":"Warehouse verification was not submitted.");
  }
 });
 async function restoreLatestDemoConfig(){
  let saved=null;
  try{saved=JSON.parse(localStorage.getItem(CONFIG_KEY)||"null");}catch{}
  if(saved&&typeof saved==="object"){
   $("environment-key").value=typeof saved.environmentKey==="string"?saved.environmentKey:"";
   $("feature-name").value=typeof saved.featureName==="string"?saved.featureName:"fp_signup_button_label_2f6d0eaad3";
   $("control-label").value=typeof saved.controlLabel==="string"?saved.controlLabel:"Start free trial";
   currentTreatmentValue=typeof saved.treatmentValue==="string"?saved.treatmentValue:"";
  }
  $("event-name").value=DEFAULT_DEMO_CONVERSION_EVENT;
  try{
   const response=await fetch("data/latest-provisioning.json?ts="+Date.now(),{cache:"no-store"});
   if(response.ok){
    const data=await response.json(),artifact=data.artifact||{},feature=artifact.result?.feature,metric=artifact.result?.metric,proposal=artifact.proposal,treatment=artifact.result?.treatment||proposal?.treatment;
    if(typeof feature?.name==="string"&&/^[a-z][a-z0-9_]*$/.test(feature.name)){
     if(typeof metric?.eventName!=="string"||!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(metric.eventName)||metric.eventName.startsWith("$"))throw new Error("The latest provisioning artifact has no valid case-sensitive metric event name. The SDK demo will not send an event.");
     $("event-name").value=metric.eventName;
     $("feature-name").value=feature.name;
     currentTreatmentValue=typeof treatment?.value==="string"?treatment.value.trim():"";
     if(typeof proposal?.controlLabel==="string"&&proposal.controlLabel.trim())$("control-label").value=proposal.controlLabel;
     if(saved&&typeof saved==="object"){
      saved.featureName=feature.name;
      saved.controlLabel=$("control-label").value;
      saved.eventName=metric.eventName;
      saved.treatmentValue=currentTreatmentValue;
      localStorage.setItem(CONFIG_KEY,JSON.stringify(saved));
     }
    }
   }
  }catch(error){
   const message=error instanceof Error?error.message:String(error);
   text("connection-error",message);
   if(message.includes("latest provisioning artifact has no valid case-sensitive metric event name")){
    connected=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;text("connection-badge","ERROR");$("connection-badge").className="status status-off";text("result-exposure","Not verified");text("conversion-status","The latest provisioning metric is invalid. No conversion can be sent.");return;
   }
  }
  const config=readConfig();
  if(config.environmentKey){
   try{await connect(config);}
   catch(error){connected=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;text("connection-badge","ERROR");$("connection-badge").className="status status-off";text("result-exposure","Not verified");text("connection-error",error instanceof Error?error.message:String(error));text("conversion-status","Saved settings were restored, but the SDK connection could not be revalidated.");}
  }
 }
 void restoreLatestDemoConfig();
})();