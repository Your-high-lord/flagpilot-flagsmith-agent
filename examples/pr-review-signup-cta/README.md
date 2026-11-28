# PR-review signup CTA demo

This isolated sample is the input PR for rehearsing FlagPilot's PR-to-Experiment workflow.

## Experiment opportunity

Test two signup calls to action:

- Control: **Start free trial**
- Treatment: the label returned by the Flagsmith experiment feature

Hypothesis: a clearer, lower-friction treatment label can increase completed demo signups.

The sample uses the Flagsmith browser SDK to read the experiment variation, confirms that the visitor is enrolled before enabling the conversion action, and sends the exact case-sensitive event `demo_signup_completed` after a synthetic signup action.

## Try it

1. Provision a Flagsmith experiment with feature name `fp_pr_review_signup_cta`.
2. Set the control value to `control` and the treatment value to a button label such as `Try it free`.
3. Configure the occurrence metric event as `demo_signup_completed`.
4. Serve this directory over HTTP, enter the Development client-side Environment Key, and connect.
5. Only an enrolled visitor can send one synthetic conversion.

Use a client-side Environment Key in the browser. Never expose the Organisation Management API key. This sample is isolated from the main FlagPilot operator console and does not alter the currently running FlagPilot experiment.
