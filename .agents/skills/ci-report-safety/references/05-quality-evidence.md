# 5. Fail closed on quality evidence

- Inspection coverage comes from rule definitions/enabled flags across driver and extensions, not the number of findings. Deduplicate IDs; retain required-rule and reviewed minimum-count checks. Verify image/profile behavior from real artifacts/documentation rather than assuming licensing limits or guessing config overrides.
- For this repository's Qodana coverage gate, every SARIF run must contain a nonempty invocation list and every `executionSuccessful` must be explicitly boolean `true`. `any()` can hide a failed invocation; `all()` alone passes an empty list. Missing, malformed, or truthy non-boolean success evidence must not pass.
- Add tests for mixed invocation outcomes in both orders, missing flags/lists, multiple runs, duplicates, and valid multiple invocations. Valid real reports must continue to pass. Retain failing JSON/Markdown diagnostics and nonzero CLI exits.
- Investigate configuration/interpreter causes before suppressing dynamic-analysis findings. Prefer accurate types and runtime guards; a `None` check does not prove callability. Keep reviewed suppressions local and explained, and preserve benchmark/runtime semantics.
