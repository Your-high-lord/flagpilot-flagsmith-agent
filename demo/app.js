(() => {
 const $=id=>document.getElementById(id),STORAGE_KEY="flagpilot-demo-identity-v1",CONFIG_KEY="flagpilot-demo-config-v1";
 const DEFAULT_DEMO_CONVERSION_EVENT="demo_signup_completed",ATTEMPT_DB="flagpilot-demo-safety",ATTEMPT_STORE="conversion-attempts";
 let identity=localStorage.getItem(STORAGE_KEY)||`fp-demo-${crypto.randomUUID()}`,connected=false,activeConfig=null,sdkInitialised=false,sdkEnvironmentKey=null,enrolled=false,conversionAttempted=false,connectionInFlight=false,resumeRefreshTimer=null;
 // Persist the first identity immediately so reloads and other tabs reuse the same visitor.
 localStorage.setItem(STORAGE_KEY,identity);
 const text=(id,value)=>{$(id).textContent=value;};
 const connectForm=$("connect-form"),connectButton=$("connect-button");
 function connectionMessage(message,state="info"){
  const node=$("connection-feedback");
  if(!node)return;
  node.textContent=message;
  node.dataset.state=state;
 }
 function cancelResumeRefresh(){
  if(resumeRefreshTimer!==null){
   clearTimeout(resumeRefreshTimer);
   resumeRefreshTimer=null;
  }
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
 async function hasConversionAttempt(eventIdentity){
  const db=await openAttemptDb();
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(ATTEMPT_STORE,"readonly"),request=tx.objectStore(ATTEMPT_STORE).get(eventIdentity);
    request.onsuccess=()=>resolve(Boolean(request.result));
    request.onerror=()=>reject(request.error||new Error("Could not read the persistent conversion safety state."));
    tx.onabort=()=>reject(tx.error||new Error("The persistent conversion safety read was aborted."));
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
 function readConfig(){return{environmentKey:$("environment-key").value.trim(),featureName:$("feature-name").value.trim(),controlLabel:$("control-label").value.trim(),eventName:$("event-name").value.trim()};}
 async function connect(config){
  // An explicit user action takes priority over a deferred tab-resume refresh.
  cancelResumeRefresh();
  if(connectionInFlight){
   connectionMessage("A Flagsmith check is already running. Wait for its result before starting another.","pending");
   return;
  }
  const isRecheck=connected;
  connectionInFlight=true;
  connectButton.disabled=true;
  connectButton.textContent=isRecheck?"Rechecking Flagsmith…":"Connecting to Flagsmith…";
  connectionMessage(isRecheck?"Refreshing the feature and experiment assignment from Flagsmith…":"Connecting to the FlagPilot Development environment…","pending");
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
  await window.flagsmith.identify(identity);
  const flag=window.flagsmith.getExperimentFlag(config.featureName);
  if(!flag)throw new Error(`Flagsmith did not return feature '${config.featureName}'. Check that the Development client-side Environment Key belongs to the provisioned project and that the exact feature exists in this environment.`);
  const value=String(flag.value??"");if(!value)throw new Error("Flagsmith returned an empty variation; no fallback was fabricated.");
  const label=value==="control"?config.controlLabel:value;
  $("conversion-button").textContent=label;
  const candidate=flag.experiment;
  const experiment=candidate&&typeof candidate==="object"&&typeof candidate.id==="number"&&Number.isSafeInteger(candidate.id)&&candidate.id>0&&typeof candidate.name==="string"&&candidate.name.trim().length>0?candidate:null;
  const featureEnabled=flag.enabled===true;
  enrolled=featureEnabled&&experiment?.inExperiment===true;
  const hasExperiment=!!experiment;
  // If durable deduplication state cannot be read, connection fails closed.
  conversionAttempted=enrolled?await hasConversionAttempt(identity):false;
  text("result-value",value);
  text("result-exposure",!featureEnabled
    ?"Feature disabled · no exposure"
    :enrolled
      ?`Enrolled · ${experiment.name} (#${experiment.id})`
      :hasExperiment
        ?`Not enrolled · ${experiment.name} (#${experiment.id})`
        :"No experiment metadata returned");
  text("connection-badge",!featureEnabled?"CONNECTED · FLAG DISABLED":enrolled?"ENROLLED":hasExperiment?"CONNECTED · NOT ENROLLED":"NO ACTIVE EXPERIMENT");
  $("connection-badge").className=!featureEnabled||enrolled?"status status-ready":"status status-off";$("identity-badge").className="status status-ready";
  connected=true;$("conversion-button").disabled=!enrolled||conversionAttempted;$("new-visitor").disabled=!featureEnabled||!hasExperiment;
  if(!featureEnabled)text("result-event","Blocked · waiting for experiment start");
  text("conversion-status",!featureEnabled
    ?`Draft is disabled; expected pre-start state; no exposure or conversion was recorded. Reconnect after protected start approval to verify enrolment.`
    :enrolled
      ?conversionAttempted
        ?`A conversion attempt for ${identity} is already recorded. Generate a new synthetic visitor before testing another conversion.`
        :`Loaded '${label}' and confirmed enrolment in ${experiment.name} (#${experiment.id}).`
      :hasExperiment
        ?`Experiment returned, but this visitor is not enrolled. Confirm the experiment is running in Development and that its audience includes this identity. No conversion was sent.`
        :`Feature loaded, but Flagsmith returned no experiment metadata. It may still be a draft/not running or not linked to this feature. No exposure or conversion was recorded.`);
  localStorage.setItem(CONFIG_KEY,JSON.stringify(config));
  connectionSucceeded=true;
  connectionMessage(!featureEnabled
   ?"Connected successfully. The feature exists but is disabled because the experiment is still a draft. No exposure or conversion before protected start approval."
   :enrolled
     ?`Connected and enrolled in ${experiment.name} (#${experiment.id}). You can run one synthetic conversion for this visitor.`
     :hasExperiment
       ?`Connected successfully, but this visitor is not enrolled in ${experiment.name} (#${experiment.id}). No conversion is available for this identity.`
       :"The feature lookup succeeded, but Flagsmith returned no active experiment metadata. Conversion remains disabled.","success");
 }catch(error){
  connectionMessage("Connection failed. See the error details below.","error");
  throw error;
 }finally{
  connectionInFlight=false;
  connectButton.disabled=false;
  connectButton.textContent=connectionSucceeded?"Recheck Flagsmith":"Retry connection";
 }
 }
 async function newVisitor(){identity=`fp-demo-${crypto.randomUUID()}`;localStorage.setItem(STORAGE_KEY,identity);conversionAttempted=false;text("identity-value",identity);connected=false;enrolled=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;if(!activeConfig){text("conversion-status","New synthetic visitor created. Connect Flagsmith to evaluate.");return;}try{await connect(activeConfig);}catch(e){text("connection-error",e instanceof Error?e.message:String(e));text("conversion-status","New identity could not be evaluated.");}}
 async function handleConnectionRequest(event){
  if(event)event.preventDefault();
  try{await connect(readConfig());}
  catch(error){
   connected=false;$("conversion-button").disabled=true;$("new-visitor").disabled=true;
   text("connection-badge","ERROR");$("connection-badge").className="status status-off";
   $("connection-error").textContent=error instanceof Error?error.message:String(error);
   text("result-exposure","Not verified");text("conversion-status","No conversion has been sent.");
  }
 }
 // Use a direct click handler for the visible action. Prevent the default submit
 // so the form cannot invoke the same connection twice; retain Enter-key submit.
 connectButton.addEventListener("click",handleConnectionRequest);
 connectForm.addEventListener("submit",handleConnectionRequest);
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
   text("result-event","SDK flush completed");
   text("conversion-status",`One synthetic conversion attempt '${activeConfig.eventName}' was flushed for ${eventIdentity}. Verify ingestion in the warehouse; do not retry this identity.`);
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
 // Do not poll periodically. A single debounced check is still useful when a
 // tab genuinely resumes, but is delayed long enough for an intentional click
 // to cancel it. Explicit Connect/Recheck always takes priority.
 function scheduleResumeRefresh(){
  if(document.visibilityState!=="visible"||!activeConfig||!connected||enrolled||connectionInFlight)return;
  cancelResumeRefresh();
  resumeRefreshTimer=setTimeout(()=>{
   resumeRefreshTimer=null;
   if(document.visibilityState!=="visible"||!activeConfig||!connected||enrolled||connectionInFlight)return;
   void connect(activeConfig).catch(error=>{
    text("connection-error",error instanceof Error?error.message:String(error));
    connectionMessage("Resume recheck failed. See the error details below.","error");
   });
  },250);
 }
 window.addEventListener("focus",scheduleResumeRefresh);
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible")scheduleResumeRefresh();
  else cancelResumeRefresh();
 });
 // The parent sends one explicit refresh only after its protected start
 // workflow has been verified as successful.
 window.addEventListener("message",event=>{
  if(event.origin!==window.location.origin||event.source!==window.parent||event.data?.type!=="flagpilot-refresh-demo")return;
  if(!activeConfig||!connected||enrolled||connectionInFlight)return;
  void connect(activeConfig).catch(error=>{
   text("connection-error",error instanceof Error?error.message:String(error));
   connectionMessage("Automatic post-start recheck failed. See the error details below.","error");
  });
 });
 async function restoreLatestDemoConfig(){
  let saved=null;
  try{saved=JSON.parse(localStorage.getItem(CONFIG_KEY)||"null");}catch{}
  if(saved&&typeof saved==="object"){
   $("environment-key").value=typeof saved.environmentKey==="string"?saved.environmentKey:"";
   $("feature-name").value=typeof saved.featureName==="string"?saved.featureName:"fp_signup_button_label_2f6d0eaad3";
   $("control-label").value=typeof saved.controlLabel==="string"?saved.controlLabel:"Start free trial";
  }
  $("event-name").value=DEFAULT_DEMO_CONVERSION_EVENT;
  try{
   const response=await fetch("data/latest-provisioning.json?ts="+Date.now(),{cache:"no-store"});
   if(response.ok){
    const data=await response.json(),artifact=data.artifact||{},feature=artifact.result?.feature,metric=artifact.result?.metric,proposal=artifact.proposal;
    if(typeof feature?.name==="string"&&/^[a-z][a-z0-9_]*$/.test(feature.name)){
     if(typeof metric?.eventName!=="string"||!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(metric.eventName)||metric.eventName.startsWith("$"))throw new Error("The latest provisioning artifact has no valid case-sensitive metric event name. The SDK demo will not send an event.");
     $("event-name").value=metric.eventName;
     $("feature-name").value=feature.name;
     if(typeof proposal?.controlLabel==="string"&&proposal.controlLabel.trim())$("control-label").value=proposal.controlLabel;
     if(saved&&typeof saved==="object"){
      saved.featureName=feature.name;
      saved.controlLabel=$("control-label").value;
      saved.eventName=metric.eventName;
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