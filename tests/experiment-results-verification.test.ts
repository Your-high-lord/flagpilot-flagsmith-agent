import test from "node:test";
import assert from "node:assert/strict";
import {refreshAndVerifyExperimentResults,verifyExperimentResults} from "../src/domain/experiment-results-verification.js";
const requestedAt="2026-11-29T10:00:00.000Z";
const expected={experimentId:1716,metricId:1763,eventName:"demo_signup_completed",controlVariantKey:"control",treatmentVariantKey:"try_it_free",requestedAt};
const response=(overrides:Record<string,unknown>={})=>({results:{
 as_of:"2026-11-29T10:01:00.000Z",last_error_at:null,
 payload:{metrics:[{metric_id:1763,variants:{control:{n:1,sum:0,sum_squares:0},try_it_free:{n:1,sum:1,sum_squares:1}}}]},
 ...overrides
}});
test("verifies the approved metric only after exposure and conversion appear in fresh warehouse results",()=>{
 const result=verifyExperimentResults(response(),expected);
 assert.equal(result.experimentId,1716);assert.equal(result.metricId,1763);assert.equal(result.eventName,"demo_signup_completed");
 assert.equal(result.totalExposures,2);assert.equal(result.totalConversions,1);assert.equal(result.variants.try_it_free?.conversions,1);
});
test("rejects results from before this verification request",()=>assert.throws(()=>verifyExperimentResults({results:{...response().results,as_of:"2026-11-29T09:59:59.999Z"}},expected),/older than this event-verification request/));
test("rejects a missing results object",()=>assert.throws(()=>verifyExperimentResults({results:null},expected),/not produced experiment results/));
test("rejects a different metric ID",()=>{const value=response();value.results.payload.metrics[0]!.metric_id=99;assert.throws(()=>verifyExperimentResults(value,expected),/approved metric #1763/);});
test("rejects warehouse computation errors",()=>assert.throws(()=>verifyExperimentResults(response({last_error_at:"2026-11-29T10:00:30.000Z"}),expected),/computation error/));
test("rejects results with no enrolled exposures",()=>{const value=response();value.results.payload.metrics[0]!.variants.control={n:0,sum:0,sum_squares:0};value.results.payload.metrics[0]!.variants.try_it_free={n:0,sum:0,sum_squares:0};assert.throws(()=>verifyExperimentResults(value,expected),/No enrolled identities/);});
test("rejects results when the exact event has no post-exposure conversions",()=>{const value=response();value.results.payload.metrics[0]!.variants.try_it_free={n:1,sum:0,sum_squares:0};assert.throws(()=>verifyExperimentResults(value,expected),/exact approved metric event/);});
test("rejects impossible occurrence counts",()=>{const value=response();value.results.payload.metrics[0]!.variants.try_it_free={n:1,sum:2,sum_squares:4};assert.throws(()=>verifyExperimentResults(value,expected),/invalid occurrence counts/);});
test("polls the asynchronous result endpoint after requesting a refresh",async()=>{
 const calls:string[]=[];const api={async refreshExperimentResults(id:number){calls.push("refresh:"+id);return{status:202};},async experimentResults(id:number){calls.push("read:"+id);return response();}};
 const result=await refreshAndVerifyExperimentResults(api,expected,{intervalMs:0,maxAttempts:2,wait:async()=>{}});
 assert.equal(result.totalConversions,1);assert.deepEqual(calls,["refresh:1716","read:1716"]);
});
test("continues polling an existing refresh cooldown but never claims stale results",async()=>{
 const calls:string[]=[];const rateLimit=Object.assign(new Error("rate limited"),{status:429});
 const api={async refreshExperimentResults(){throw rateLimit;},async experimentResults(){calls.push("read");return response({as_of:"2026-11-29T09:00:00.000Z"});}};
 await assert.rejects(()=>refreshAndVerifyExperimentResults(api,expected,{intervalMs:0,maxAttempts:2,wait:async()=>{}}),/not verified.*five-minute window/);assert.equal(calls.length,2);
});

test("verifies a conversion in the explicitly selected treatment variant",()=>{
 const result=verifyExperimentResults(response(),{...expected,requiredVariantKey:"try_it_free"});
 assert.equal(result.variants.try_it_free?.exposures,1);
 assert.equal(result.variants.try_it_free?.conversions,1);
});
test("rejects an overall conversion when the selected treatment variant has none",()=>{
 const value=response();
 value.results.payload.metrics[0]!.variants.control={n:2,sum:1,sum_squares:1};
 value.results.payload.metrics[0]!.variants.try_it_free={n:1,sum:0,sum_squares:0};
 assert.throws(()=>verifyExperimentResults(value,{...expected,requiredVariantKey:"try_it_free"}),/no post-exposure conversion in the selected variant 'try_it_free'/);
});
test("rejects a required variant that is not part of the approved experiment",()=>{
 assert.throws(()=>verifyExperimentResults(response(),{...expected,requiredVariantKey:"unexpected"}),/not part of the approved experiment/);
});
