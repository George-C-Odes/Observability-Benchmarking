---
description: "Review the current change with repository-specific risk and validation checks"
---

# Review Current Change

Review the working-tree diff without changing files.

1. Route each changed path through `AGENTS.md` and load only the applicable implementation-map recipe.
2. Check correctness, regressions, security, and nearby test coverage.
3. For benchmark surfaces, verify endpoint, telemetry, service identity, and resource parity.
4. For generated docs, confirm the template source changed and generated output matches.
5. For workflows and composite actions, confirm action SHA pinning, that path checks run before the first write by any step, and that split-job gates check each `needs.<job>.result`.
6. For tests of version pins or generated locks, confirm they pass unchanged after the next routine version update, and that relays reject edits to generated files they do not regenerate (`ci-report-safety` section 9).
7. For each confirmed finding, search for siblings with the same root cause.
8. For dashboard UI, check semantics, keyboard use, focus, contrast, theme tokens, responsive behavior, and touch targets.

Return findings ordered by severity with exact file locations and minimal remediations. End with validation performed and residual risk. Do not invent findings merely to fill categories.
