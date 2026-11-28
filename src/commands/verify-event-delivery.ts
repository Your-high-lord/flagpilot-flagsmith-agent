import {appendFile,mkdir,readFile,writeFile} from "node:fs/promises";
import {FlagsmithApi,isRecord} from "../flagsmith/api.js";
import {fetchAndVerifyLiveMetric} from "../domain/metric-verification.js";
import {refreshAndVerifyExperimentResults} from "../domain/experiment-results-verification.js";
import {validateProvisioningArtifact} from "../domain/provisioning-artifact.js";
function required(name:string):string{const value=process.env[name]?.trim();if(!value)throw new Error(name+" is required.");return value;}
function positiveInteger(name:string):number{const raw=required(name);if(!/^[1-9][0-9]*$/.test(raw))throw new Error(name+" must be a positive integer.");const value=Number(raw);if(!Number.isSafeInteger(value))throw new Error(name+" is outside the safe integer range.");return value;}
const projectId=positiveInteger("FLAGSMITH_PROJECT_ID"),experimentId=positiveInteger("EXPERIMENT_ID"),provisionRunId=positiveInteger("PROVISION_RUN_ID"),startRunId=positiveInteger("START_RUN_ID");
const environmentKey=required("FLAGSMITH_ENVIRONMENT_KEY"),artifactPath=required("PROVISION_RESULT_PATH"),apiKey=required("FLAGSMITH_API_KEY");
const expectedVariant=required("EXPECTED_VARIANT");
if(!["any","control","treatment"].includes(expectedVariant))throw new Error("EXPECTED_VARIANT must be any, control or treatment.");
const raw=JSON.parse(await readFile(artifactPath,"utf8")) as unknown;
const artifact=validateProvisioningArtifact(raw,{projectId,environmentKey,experimentId});
const api=new FlagsmithApi({apiKey,environmentKey,...(process.env.FLAGSMITH_API_URL?{apiUrl:process.env.FLAGSMITH_API_URL}:{})});
const liveExperiment=await api.getExperiment(experimentId);
if(!isRecord(liveExperiment)||Number(liveExperiment.id)!==experimentId||liveExperiment.name!==artifact.result.experiment.name||String(liveExperiment.status).toLowerCase()!=="running")
 throw new Error("The selected Flagsmith experiment is not the exact provisioned experiment in Running status. Start approval and live status must be verified before event checking.");
await fetchAndVerifyLiveMetric(api,{id:artifact.result.metric.id,name:artifact.result.metric.name,eventName:artifact.result.metric.eventName});
const requestedAt=new Date().toISOString();
const treatmentVariantKey=artifact.result.treatment.key;
const requiredVariantKey=expectedVariant==="control"?"control":expectedVariant==="treatment"?treatmentVariantKey:undefined;
const evidence=await refreshAndVerifyExperimentResults(api,{experimentId,metricId:artifact.result.metric.id,eventName:artifact.result.metric.eventName,controlVariantKey:"control",treatmentVariantKey,requestedAt,...(requiredVariantKey?{requiredVariantKey}:{})});
const output={status:"verified",evidenceType:"flagsmith_experiment_results",provisionRunId,startRunId,experimentId,featureId:artifact.result.feature.id,metricId:evidence.metricId,metricName:artifact.result.metric.name,eventName:evidence.eventName,expectedVariant,requestedAt,asOf:evidence.asOf,totalExposures:evidence.totalExposures,totalConversions:evidence.totalConversions,variants:evidence.variants,verifiedAt:new Date().toISOString()};
await mkdir("artifacts",{recursive:true});await writeFile("artifacts/event-verification-result.json",JSON.stringify(output,null,2)+"\n");
const lines=[
"## FlagPilot · Exact conversion delivery verified",
"- **Required variant:** "+(expectedVariant==="any"?"Any variant":expectedVariant==="control"?"Control":"Treatment ("+treatmentVariantKey+")"),
"- **Provisioning run:** #"+provisionRunId,"- **Successful start run:** #"+startRunId,
"- **Experiment:** "+artifact.result.experiment.name+" (#"+experimentId+")",
"- **Metric:** "+artifact.result.metric.name+" · `"+artifact.result.metric.eventName+"` (#"+evidence.metricId+")",
"- **Warehouse results as of:** "+evidence.asOf,"- **Enrolled exposures:** "+evidence.totalExposures,
"- **Post-exposure conversions:** "+evidence.totalConversions,
"- **Control:** "+(evidence.variants.control?.exposures??0)+" exposures · "+(evidence.variants.control?.conversions??0)+" conversions",
"- **Treatment:** "+(evidence.variants[artifact.result.treatment.key]?.exposures??0)+" exposures · "+(evidence.variants[artifact.result.treatment.key]?.conversions??0)+" conversions","",
"> Verification uses the exact metric ID whose live event definition was re-read before querying Flagsmith experiment results. The warehouse result joins conversions to enrolled identities; an SDK flush alone is not treated as ingestion proof."
].join("\n");
console.log(lines);if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,lines+"\n");
