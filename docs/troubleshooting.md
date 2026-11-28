# Troubleshooting

## GitHub setup workflow cannot find a project/environment

Check that organisation and project names match exactly. Do not create a second project to work around a lookup error. Inspect the CLI output and verify the selected account.

## PR review is visible but promotion is blocked
A PR can be analysed even when it is a draft or targets a branch other than the repository's default branch. These reviews remain read-only. To promote an experiment, the PR must be open, non-draft, target the verified default branch, have a complete diff, and pass the deterministic instrumentation checks. Marking the PR ready for review or retargeting it requires a new PR analysis so the reviewed source metadata is current.

## External PR review fails with HTTP 403 or rate limit
External public PRs must use `PUBLIC_GITHUB_TOKEN`; FlagPilot will not reuse its own repository-scoped `GITHUB_TOKEN` for another repository or silently rely on unauthenticated API access. Create a fine-grained token restricted to the target public repository with Metadata: read-only and Pull requests: read. Add it as an Environment secret to both `github-pages` and `flagsmith-create`. The latter is required for the final source-PR recheck after human approval. Re-submit a fresh review after configuring the secret. If GitHub reports a future rate-limit reset, wait until that time or use a token with remaining quota; FlagPilot stops automatic retries rather than repeatedly calling the rate-limited endpoint.

## Environment key missing after creation

The setup workflow must read the newly created environment back through the CLI. If it cannot locate the client-side key, stop. Do not infer it from an ID or paste an organisation token into a variable.

## Warehouse missing or Pending Connection

Experiments require a connected warehouse. Enable the managed Flagsmith warehouse in the target environment and send its first event. Pending Connection can persist while the first event is processed. Wait for Connected; contact the hackathon Discord if it errors or the managed warehouse is unavailable.

## Experiment API returns 401 or 403

Check that the organisation API key is valid and has access to the project. If Experimentation is not enabled for the hackathon account, ask the organiser/Flagsmith team for the promised licensing unblock. Do not try another account or undocumented endpoint to bypass access.

## No exposure events

- Ensure each treatment multivariate option has a non-empty unique key.
- Identify the user before calling `getExperimentFlag`.
- Call `getExperimentFlag` at the point the variation is displayed.
- Keep the same identity for exposure and conversion.
- Call `flushEvents()` after test conversions.

## Conversions are not counted

The event name is case-sensitive and must exactly match the metric definition. Conversions only count after the identity's first exposure. Ensure the demo sends the event using the same identity.

## CLI command fails

Check the Flagsmith/setup-cli installation step and confirm CLI v2.0.0 is installed. Review the exact command error. Do not blindly retry a write command after a timeout; inspect the Flagsmith project first.
