import {mkdir,readFile,writeFile,appendFile} from "node:fs/promises";
import {prepareProposalFromReview} from "../domain/pr-review-promotion.js";
import {createGitHubApiClient,selectGitHubApiToken} from "../domain/github-api.js";
import {assertSourcePullRequestCurrent} from "../domain/pr-source-current.js";

function required(name:string):string{const value=process.env[name]?.trim();if(!value)throw new Error(`${name} is required.`);return value;}
function numeric(name:string):number{const raw=required(name);if(!/^\d+$/.test(raw))throw new Error(`${name} must be a whole number.`);const value=Number(raw);if(!Number.isSafeInteger(value))throw new Error(`${name} is outside the safe integer range.`);return value;}
const repositoryFullName=required("GITHUB_REPOSITORY");
const reviewRunId=numeric("REVIEW_RUN_ID");
const rolloutPercentage=numeric("ROLLOUT_PERCENTAGE");
const timeframeDays=numeric("TIMEFRAME_DAYS");
if(process.env.CONFIRM_PROVISION!=="true")throw new Error("Explicit confirmation is required before preparing a PR-derived Flagsmith draft.");
if(process.env.CONFIRM_EVENT_DELIVERY!=="true")throw new Error("A human must explicitly confirm that the exact event was delivered to Flagsmith and the connected warehouse before promotion.");
const reportPath="artifacts/source-review/pr-review.json";
const report=JSON.parse(await readFile(reportPath,"utf8")) as unknown;
if(!report||typeof report!=="object"||Array.isArray(report))throw new Error("The downloaded PR review report is invalid.");
const record=report as Record<string,unknown>;
const pr=record.pullRequest as Record<string,unknown>|undefined;
if(!pr||typeof pr.url!=="string"||typeof pr.headSha!=="string"||typeof pr.baseSha!=="string")throw new Error("The PR review is missing immutable source commit metadata.");
const target=new URL(pr.url);
const match=target.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/);
if(target.hostname!=="github.com"||!match)throw new Error("The source PR URL is not a valid public GitHub pull request.");
const targetRepository=`${match[1]}/${match[2]}`;
const token=selectGitHubApiToken({
  workflowRepository:required("GITHUB_REPOSITORY"),
  targetRepository,
  workflowToken:process.env.GITHUB_TOKEN,
  publicToken:process.env.PUBLIC_GITHUB_TOKEN
});
const githubGet=createGitHubApiClient(token);
const repositoryMetadata=await githubGet<{default_branch?:string}>(`https://api.github.com/repos/${targetRepository}`);
if(!repositoryMetadata.default_branch)throw new Error("Could not recheck the source repository default branch.");
const current=await githubGet<{state?:string;draft?:boolean;head?:{sha?:string};base?:{sha?:string;ref?:string}}>(`https://api.github.com/repos/${targetRepository}/pulls/${match[3]}`);
assertSourcePullRequestCurrent({
  headSha:pr.headSha,
  baseSha:pr.baseSha,
  baseRef:typeof pr.baseRef==="string"?pr.baseRef:"",
  defaultBranch:typeof pr.defaultBranch==="string"?pr.defaultBranch:""
},{...current,defaultBranch:repositoryMetadata.default_branch});
if(!current.head?.sha||!current.base?.sha)throw new Error("The source PR recheck omitted head/base commit SHAs; refusing promotion.");
const evidence=record.instrumentationEvidence as import("../domain/instrumentation-evidence.js").InstrumentationSourceEvidence|undefined;
if(!evidence)throw new Error("The PR review report has no deterministic instrumentation source evidence.");
const prepared=prepareProposalFromReview(report,{reviewRunId,repositoryFullName,rolloutPercentage,timeframeDays,currentHeadSha:current.head.sha,currentBaseSha:current.base.sha,sourceEvidence:evidence});
await mkdir("artifacts",{recursive:true});
const requestId=typeof record.requestId==="string"?record.requestId:"manual";
if(!/^[A-Za-z0-9._-]{1,80}$/.test(requestId))throw new Error("Source review request ID is invalid.");
await writeFile("artifacts/plan.json",JSON.stringify({requestId,proposal:prepared.proposal,source:prepared.source,preparedAt:new Date().toISOString()},null,2));
const lines=[
"## FlagPilot · PR review approved for Flagsmith provisioning",
`- **Source PR:** [${prepared.source.pullRequestTitle}](${prepared.source.pullRequestUrl})`,
`- **Review run:** [#${prepared.source.reviewRunId}](https://github.com/${repositoryFullName}/actions/runs/${prepared.source.reviewRunId})`,
`- **Feature flag:** \`${prepared.proposal.featureName}\``,
`- **Control:** ${prepared.proposal.controlLabel}`,
`- **Treatment:** ${prepared.proposal.treatment.value} (${prepared.proposal.treatment.allocation}%)`,
`- **Metric:** ${prepared.proposal.metric.name} / \`${prepared.proposal.metric.eventName}\``,
`- **Experiment rollout:** ${prepared.proposal.rolloutPercentage}% of eligible identities`,
`- **Measurement window:** ${prepared.proposal.timeframeDays} days`,
"",
"> The plan is schema-validated. No Flagsmith resources have been written yet. The next job pauses for the protected flagsmith-create approval; experiment start remains a separate approval."
].join("\n");
console.log(lines);
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,lines+"\n");
