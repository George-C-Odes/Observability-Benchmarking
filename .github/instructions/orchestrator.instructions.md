---
description: "Orchestrator security boundaries, structure, and validation"
applyTo: "utils/orchestrator/**"
---

# Orchestrator

The orchestrator turns dashboard actions into local commands and file operations. Treat it as the main attack surface.

- Start with `utils/orchestrator/README.md`. Layers: `resource/` (API boundary) → `application/` (business rules) → `domain/` (parsing, tokenizing). Extend the matching tests under `src/test/java`.
- Security-sensitive: `CommandPolicy`, `CommandGroupValidator` and validators, `WorkspacePathValidator`, environment-file handling, `ProcessCommandRunner`, job admission and streaming, and the bearer-auth filters (`RequireOrchestratorAuth`). Trace dashboard input to `ProcessBuilder`, filesystem paths, and proxied URLs; flag command injection, traversal, SSRF, auth bypass, races, and leaks. The blank-key bypass is an intentional local-development mode.
- Quality config lives in `utils/orchestrator/quality/`: Spotless (google-java-format, 100 columns), PMD, SpotBugs, and Javadoc checks.

## Validate

From `utils/orchestrator`: `mvn verify -B` (it includes the Spotless check). Do not substitute `mvn checkstyle:check`: invoked directly, it ignores the quality profile.
