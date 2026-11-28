import {mkdir,writeFile,appendFile} from "node:fs/promises";
import {createProposal} from "../ai/gemini.js";
const request=process.env.EXPERIMENT_REQUEST?.trim();
if(!request)throw new Error("EXPERIMENT_REQUEST input is required.");
if(request.length>2000)throw new Error("Experiment request must be 2,000 characters or fewer.");
const requestId=process.env.REQUEST_ID?.trim()||"manual";
if(!/^[A-Za-z0-9._-]{1,80}$/.test(requestId))throw new Error("REQUEST_ID must contain only letters, numbers, dots, underscores or hyphens.");
const proposal=await createProposal(request);
await mkdir("artifacts",{recursive:true});
await writeFile("artifacts/plan.json",JSON.stringify({requestId,proposal,createdAt:new Date().toISOString()},null,2));
const summary=[
"## FlagPilot experiment proposal",
`**Request:** ${requestId}`,
`**Experiment:** ${proposal.experimentName}`,
`**Feature:** \`${proposal.featureName}\``,
`**Hypothesis:** ${proposal.hypothesis}`,
`**Audience:** All users · **Rollout:** ${proposal.rolloutPercentage}%`,
`**Control:** ${proposal.controlLabel} (${100-proposal.treatment.allocation}%)`,
`**Treatment:** ${proposal.treatment.value} (${proposal.treatment.allocation}%) · key \`${proposal.treatment.key}\``,
`**Metric:** ${proposal.metric.name} · event \`${proposal.metric.eventName}\``,
`**Timeframe:** ${proposal.timeframeDays} day(s)`,
"",
"> No Flagsmith resources have been created by the planning job. Creation waits for the protected approval.",
""
].join("\n");
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,summary);
