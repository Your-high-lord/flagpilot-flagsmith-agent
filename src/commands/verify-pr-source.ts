import {readFile} from "node:fs/promises";
import {parsePullRequestUrl} from "../domain/pr-review.js";
import {assertSourcePullRequestCurrent} from "../domain/pr-source-current.js";
import {createGitHubApiClient,selectGitHubApiToken} from "../domain/github-api.js";
function required(name:string):string{const value=process.env[name]?.trim();if(!value)throw new Error(`${name} is required.`);return value;}
const plan=JSON.parse(await readFile("artifacts/plan.json","utf8")) as {source?:{pullRequestUrl?:string;sourceHeadSha?:string;sourceBaseSha?:string;sourceBaseRef?:string;sourceDefaultBranch?:string}};
const source=plan.source;
if(!source?.pullRequestUrl||!source.sourceHeadSha||!source.sourceBaseSha)throw new Error("The validated plan is missing its source pull request and immutable commit SHAs.");
const target=parsePullRequestUrl(source.pullRequestUrl);
const targetRepository=`${target.owner}/${target.repo}`;
const token=selectGitHubApiToken({
  workflowRepository:required("GITHUB_REPOSITORY"),
  targetRepository,
  workflowToken:process.env.GITHUB_TOKEN,
  publicToken:process.env.PUBLIC_GITHUB_TOKEN
});
const githubGet=createGitHubApiClient(token);
const repository=await githubGet<{default_branch?:string}>(`https://api.github.com/repos/${targetRepository}`);
if(!repository.default_branch)throw new Error("Could not recheck source repository default branch immediately before provisioning.");
const current=await githubGet<{state?:string;draft?:boolean;head?:{sha?:string};base?:{sha?:string;ref?:string}}>(`https://api.github.com/repos/${targetRepository}/pulls/${target.number}`);
assertSourcePullRequestCurrent({
  headSha:source.sourceHeadSha,
  baseSha:source.sourceBaseSha,
  baseRef:source.sourceBaseRef||"",
  defaultBranch:source.sourceDefaultBranch||""
},{...current,defaultBranch:repository.default_branch});
console.log(`Source PR is still open and unchanged at head ${source.sourceHeadSha} and base ${source.sourceBaseSha}.`);
