(() => {
  const FEATURE_NAME = "fp_pr_review_signup_cta";
  const CONTROL_LABEL = "Start free trial";
  const CONVERSION_EVENT = "demo_signup_completed";
  const IDENTITY_KEY = "flagpilot-pr-review-signup-visitor";

  const form = document.getElementById("connect-form");
  const environmentKeyInput = document.getElementById("environment-key");
  const signupButton = document.getElementById("signup-button");
  const status = document.getElementById("status");

  const identity = sessionStorage.getItem(IDENTITY_KEY) || `pr-review-demo-${crypto.randomUUID()}`;
  sessionStorage.setItem(IDENTITY_KEY, identity);

  let enrolled = false;
  let conversionSent = false;

  form.addEventListener("submit", async event => {
    event.preventDefault();
    signupButton.disabled = true;
    status.textContent = "Connecting to Flagsmith…";

    try {
      if (!window.flagsmith) throw new Error("The Flagsmith browser SDK did not load.");
      const environmentKey = environmentKeyInput.value.trim();
      if (!/^[\x21-\x7E]+$/.test(environmentKey)) {
        throw new Error("Copy only the printable client-side Development Environment Key.");
      }

      await window.flagsmith.init({ environmentID: environmentKey, enableEvents: true });
      await window.flagsmith.identify(identity);

      const variation = window.flagsmith.getExperimentFlag(FEATURE_NAME);
      if (!variation || !variation.enabled) throw new Error("The signup experiment feature is not enabled.");

      const experiment = variation.experiment;
      enrolled = experiment?.inExperiment === true;
      const returnedValue = String(variation.value ?? "");
      signupButton.textContent = returnedValue === "control" ? CONTROL_LABEL : returnedValue || CONTROL_LABEL;
      signupButton.disabled = !enrolled;
      status.textContent = enrolled
        ? `Enrolled in ${experiment.name} (#${experiment.id}). Your assigned signup copy is ready.`
        : "This visitor is not enrolled. No conversion can be sent.";
    } catch (error) {
      enrolled = false;
      signupButton.disabled = true;
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  });

  signupButton.addEventListener("click", async () => {
    if (!enrolled || conversionSent) return;
    conversionSent = true;
    signupButton.disabled = true;

    // This sample simulates a completed signup. A production app should call its
    // real signup endpoint first and track only after the server confirms success.
    window.flagsmith.trackEvent("demo_signup_completed", {
      metadata: { source: "pr_review_signup_cta_demo", synthetic: true }
    });
    await window.flagsmith.flushEvents();
    status.textContent = "One synthetic signup conversion was sent. Check the exact metric in the Flagsmith warehouse.";
  });
})();
