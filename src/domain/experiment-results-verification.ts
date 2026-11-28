import {isRecord} from "../flagsmith/api.js";

export interface ExpectedExperimentResults {
  experimentId:number;
  metricId:number;
  eventName:string;
  controlVariantKey:string;
  treatmentVariantKey:string;
  requestedAt:string;
  requiredVariantKey?:string;
}
export interface VariantDeliveryEvidence {exposures:number;conversions:number}
export interface ExperimentResultsEvidence {
  experimentId:number; metricId:number; eventName:string; asOf:string;
  totalExposures:number; totalConversions:number;
  variants:Record<string,VariantDeliveryEvidence>;
}
function validDate(value:unknown,label:string):number {
  if(typeof value!=="string")throw new Error("Flagsmith experiment results are missing "+label+".");
  const parsed=Date.parse(value);
  if(!Number.isFinite(parsed))throw new Error("Flagsmith experiment results contain an invalid "+label+".");
  return parsed;
}
function validVariant(value:unknown,key:string):VariantDeliveryEvidence {
  if(!isRecord(value))return {exposures:0,conversions:0};
  const n=value.n,sum=value.sum;
  if(typeof n!=="number"||!Number.isSafeInteger(n)||n<0||typeof sum!=="number"||!Number.isFinite(sum)||sum<0||sum>n+1e-9)
    throw new Error("Flagsmith returned invalid occurrence counts for variant '"+key+"'.");
  return {exposures:n,conversions:sum};
}
/** Verify warehouse-backed results for the metric attached to the approved proposal.
 * Flagsmith attributes conversions to identities only after their first exposure.
 */
export function verifyExperimentResults(value:unknown,expected:ExpectedExperimentResults):ExperimentResultsEvidence {
  for(const [label,id] of [["experimentId",expected.experimentId],["metricId",expected.metricId]] as const)
    if(!Number.isSafeInteger(id)||id<=0)throw new Error("Expected "+label+" must be a positive safe integer.");
  if(!expected.eventName||!expected.controlVariantKey||!expected.treatmentVariantKey||expected.controlVariantKey===expected.treatmentVariantKey)
    throw new Error("Expected experiment metric and variant identity is invalid.");
  const requestedAt=validDate(expected.requestedAt,"verification request timestamp");
  if(!isRecord(value)||!isRecord(value.results))throw new Error("Flagsmith has not produced experiment results yet.");
  const result=value.results,asOf=validDate(result.as_of,"results as_of timestamp");
  if(asOf<requestedAt)throw new Error("Flagsmith results are older than this event-verification request; a fresh warehouse refresh is required.");
  if(result.last_error_at!==null&&result.last_error_at!==undefined)throw new Error("Flagsmith recorded a warehouse-results computation error at "+String(result.last_error_at)+".");
  if(!isRecord(result.payload)||!Array.isArray(result.payload.metrics))throw new Error("Flagsmith results do not contain a metric results array.");
  const matches=result.payload.metrics.filter(item=>isRecord(item)&&Number(item.metric_id)===expected.metricId);
  if(matches.length!==1)throw new Error("Flagsmith results do not contain exactly one entry for approved metric #"+expected.metricId+".");
  const metric=matches[0] as Record<string,unknown>;
  if(!isRecord(metric.variants))throw new Error("Flagsmith results do not contain per-variant metric aggregates.");
  const variants:Record<string,VariantDeliveryEvidence>={};
  for(const key of new Set([expected.controlVariantKey,expected.treatmentVariantKey]))variants[key]=validVariant(metric.variants[key],key);
  const totalExposures=Object.values(variants).reduce((sum,item)=>sum+item.exposures,0);
  const totalConversions=Object.values(variants).reduce((sum,item)=>sum+item.conversions,0);
  if(totalExposures<1)throw new Error("No enrolled identities are present in the refreshed results for the approved experiment.");
  if(totalConversions<1)throw new Error("The exact approved metric event '"+expected.eventName+"' has not been recorded as a post-exposure conversion in the refreshed warehouse results.");
  if(expected.requiredVariantKey!==undefined){
    if(expected.requiredVariantKey!==expected.controlVariantKey&&expected.requiredVariantKey!==expected.treatmentVariantKey)
      throw new Error("The requested verification variant is not part of the approved experiment.");
    const selected=variants[expected.requiredVariantKey];
    if(!selected||selected.exposures<1)
      throw new Error("No enrolled identities are present in the selected variant '"+expected.requiredVariantKey+"'.");
    if(selected.conversions<1)
      throw new Error("The exact approved metric event '"+expected.eventName+"' has no post-exposure conversion in the selected variant '"+expected.requiredVariantKey+"'.");
  }
  return {experimentId:expected.experimentId,metricId:expected.metricId,eventName:expected.eventName,asOf:String(result.as_of),totalExposures,totalConversions,variants};
}
export interface ExperimentResultsReader {
  refreshExperimentResults(experimentId:number):Promise<unknown>;
  experimentResults(experimentId:number):Promise<unknown>;
}
export interface RefreshVerificationOptions {
  requestedAt?:string;intervalMs?:number;maxAttempts?:number;wait?:(milliseconds:number)=>Promise<void>;
}
const delay=(milliseconds:number)=>new Promise<void>(resolve=>setTimeout(resolve,milliseconds));
/** Request one warehouse refresh and poll the asynchronous Flagsmith result. */
export async function refreshAndVerifyExperimentResults(api:ExperimentResultsReader,expected:ExpectedExperimentResults,options:RefreshVerificationOptions={}):Promise<ExperimentResultsEvidence> {
  const requestedAt=options.requestedAt??expected.requestedAt,intervalMs=options.intervalMs??10_000,maxAttempts=options.maxAttempts??18,wait=options.wait??delay;
  if(!Number.isSafeInteger(intervalMs)||intervalMs<0||!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>60)
    throw new Error("Experiment results polling configuration is invalid.");
  let rateLimited=false;
  try{await api.refreshExperimentResults(expected.experimentId);}
  catch(error){if(isRecord(error)&&error.status===429)rateLimited=true;else throw error;}
  let lastReason="Flagsmith results are still being computed.";
  for(let attempt=0;attempt<maxAttempts;attempt++){
    if(attempt>0)await wait(intervalMs);
    const current=await api.experimentResults(expected.experimentId);
    try{return verifyExperimentResults(current,{...expected,requestedAt});}
    catch(error){lastReason=error instanceof Error?error.message:String(error);}
  }
  const suffix=rateLimited
    ?" Flagsmith rate-limited the refresh because another refresh was requested within its five-minute window."
    :" Flagsmith accepted the refresh, but its warehouse aggregation did not become available within the polling window.";
  throw new Error("Exact conversion delivery is not verified. "+lastReason+suffix+" Wait for warehouse ingestion and the refresh cooldown, then run verification again.");
}
