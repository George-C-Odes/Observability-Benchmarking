---
name: benchmark-integrity
description: "Check benchmark targets for endpoint, telemetry, identity, and resource parity. Use when implementing or reviewing changes under services/, compose/, config/, or utils/wrk2/, and when adding, renaming, or removing a benchmark target."
---

# Benchmark Integrity

Use this skill when adding or changing a benchmark service, endpoint, observability export, Compose service, or load target.

## Workflow

The parity contract (endpoint, telemetry, `service.name`, Compose resources, wrk2, thin services) is owned by `.apm/instructions/benchmark-services.instructions.md`. This skill is the procedure for checking a change against it.

1. Read the changed service, its tests, and one sibling with the same threading model.
2. Diff the change against the sibling item by item on the contract: route and response, cache and sleep/log semantics, each telemetry signal, `service.name`, and every Compose setting.
3. When a service is added, renamed, or removed, also check the wiring in "Adding a target" below.
4. Run the changed module's Validate section from its instruction file.
5. After adding a service, or upgrading a framework in a way that touches telemetry, run the `parity` group of `integration-tests/run-integration-tests.sh` against the running stack. It measures each service against `integration-tests/parity.json`. Without a stack, report the group as skipped.

## Adding a target

A new benchmark target needs all of: source, Dockerfile, README template and tests under `services/<lang>/<framework>/`; a `SERVICES`-profile Compose entry in `compose/docker-compose.yml` with sibling resources and network; OTel metrics, traces, and logs through Alloy with `service.name` set; a wrk2/benchmark target entry (`config/benchmark-targets.txt`) and dashboard selection if selectable; Grafana panels queryable by `service_name`; and template doc updates (`README.template.md`, `docs/tools-technologies.template.md`, `docs/benchmarking.template.md`) then re-render the generated docs. See `docs/adding-a-service.md`.

## Output

Prioritize findings by impact. Label comparison-distorting issues as **fairness concerns**. Cite paths and lines, propose the smallest fix, and list validation actually run.
