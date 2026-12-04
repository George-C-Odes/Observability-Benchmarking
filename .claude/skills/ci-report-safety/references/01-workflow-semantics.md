# 1. Validate workflow semantics, not just YAML

- Check GitHub expression context availability at the exact key. `runner` and `env` are not available in job-level `env`; derive runner paths in a step and export through `GITHUB_ENV`, or use a context permitted at that key. A successful YAML parse does not establish an executable workflow.
- Run actionlint on changed workflows. Keep its version reproducible; if the validator lacks a supported runner label, verify the label separately and filter only that diagnostic. Do not hide expression or security errors to obtain a passing result.
- Preserve full-SHA action pins, version comments, least privileges, and checkout credential policy. A job timeout is not a local helper timeout.
- Trace scan, summary, upload, and Pages consumers together. Distinguish scanner failure, findings, coverage, and report availability. Do not add `continue-on-error` or loosen a gate merely to retain diagnostics; retain artifacts after failure using deliberate conditions and preserve the failure status.
- When a job is split into producer jobs plus a gate, the gate must require every `needs.<job>.result` to be `success`, not only the step outcomes passed as outputs. A step that fails after the scan step (for example a SARIF upload) otherwise fails its job while the gate passes.
- `paths` filters are evaluated in order, and a later `!` pattern excludes earlier matches. Compare trigger lists in order, never sorted.

### Privileged event checkout gate

- In `workflow_run` or other privileged event consumers, use a literal trusted `refs/heads/main` checkout in every executable job. Never check out the triggering branch, fork SHA, or artifact-supplied revision. A same-repository run filter is defense in depth, not authorization to execute a feature branch.
- For Pages, compare each checkout's commit with the inventory's trusted commit before running repository code or local actions; fail closed if main moved between jobs. Keep the deploy job isolated from repository execution. A computed checkout ref can obscure provenance for reviewers and analyzers even when its producer is trusted.
- Extend `scripts/ci/workflow-policy.test.mjs` whenever this wiring changes. Preserve the explicit checkout and revision-comparison assertions alongside actionlint/zizmor checks.
