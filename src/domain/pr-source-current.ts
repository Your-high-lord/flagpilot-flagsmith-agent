export interface SourcePullRequestSnapshot{
  state?:string;
  draft?:boolean|undefined;
  head?:{sha?:string};
  base?:{sha?:string;ref?:string};
  defaultBranch?:string;
}
export interface ExpectedSourcePullRequest{
  headSha:string;
  baseSha:string;
  baseRef:string;
  defaultBranch:string;
}
export function assertSourcePullRequestCurrent(expected:ExpectedSourcePullRequest,current:SourcePullRequestSnapshot):void{
  if(current.state!=="open")throw new Error("FlagPilot refused provisioning: the source pull request is no longer open.");
  if(current.draft!==false)throw new Error("FlagPilot refused provisioning: the source pull request is now a draft or its draft status could not be verified.");
  if(!expected.defaultBranch||expected.baseRef!==expected.defaultBranch||current.defaultBranch!==expected.defaultBranch||current.base?.ref!==expected.defaultBranch)
    throw new Error("FlagPilot refused provisioning: the source pull request must still target the repository's verified default branch.");
  if(current.head?.sha!==expected.headSha||current.base?.sha!==expected.baseSha)
    throw new Error("FlagPilot refused provisioning: the source pull request changed after review or approval. Run a fresh review.");
}
