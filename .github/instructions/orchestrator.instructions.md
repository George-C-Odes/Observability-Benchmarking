---
description: "Orchestrator security boundaries, structure, and validation"
applyTo: "utils/orchestrator/**"
---

# Orchestrator

The orchestrator turns dashboard actions into local commands and file operations. Treat it as the main attack surface.

- Layers: `resource/` (API boundary) → `application/` (business rules) → `domain/` (parsing, tokenizing). Extend matching tests under `src/test/java`.
- Security-sensitive: `CommandPolicy`, `CommandGroupValidator` and validators, `WorkspacePathValidator`, environment-file handling, `ProcessCommandRunner`, job admission and streaming, and the bearer-auth filters (`RequireOrchestratorAuth`). Trace dashboard input to `ProcessBuilder`, filesystem paths, and proxied URLs; flag command injection, traversal, SSRF, auth bypass, races, and leaks. The blank-key bypass is an intentional local-development mode.
- Quality config lives in `utils/orchestrator/quality/` (Spotless google-java-format at 100 columns, PMD, SpotBugs, Javadoc checks).
- Validate with `mvn verify -B` from `utils/orchestrator`, including for comment-only edits, because Spotless re-wraps comments.
