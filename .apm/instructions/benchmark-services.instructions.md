---
description: "Keep benchmark targets, Compose wiring, telemetry, and load generation comparable"
applyTo: "services/**, compose/**, config/**, utils/wrk2/**"
---

# Benchmark Parity

Comparable targets must do equivalent work. Apply the `benchmark-integrity` skill for any change here.

- Same endpoint (`GET /hello/platform|virtual|reactive`), response shape, cache behavior (`CACHE_SIZE`), and sleep/log query semantics across variants.
- Same telemetry: metrics, traces, and logs through OTel → Alloy (`config/alloy/config.alloy`) to Mimir, Tempo, and Loki, plus Pyroscope profiles. A target that exports fewer signals looks faster unfairly.
- `service.name` is set, stable, and unique per variant.
- Compose CPU, memory, ulimit, health check, network, profile, and runtime user match sibling targets. Every service belongs to the right profile (`OBS`, `SERVICES`, `RAIN_FIRE`, `CONTROL`). `HOST_REPO` must resolve to the repo root.
- wrk2 runs in constant-throughput mode; parameters (`WRK_*`) and runtime versions live in `compose/.env`. Never compare instrumented with uninstrumented targets.
- wrk2 output alone never supports a published figure. Verify the run against Mimir with `node scripts/benchmarks/verify-run.mjs` and publish only rows marked publishable (`docs/adr/0006-verify-results-with-server-side-telemetry.md`).
- The decisions behind these rules are in `docs/adr/`. A change to what is compared needs a new or superseding record.
- Shared JVM options are Compose anchors in `compose/docker-compose.yml`; a change affects every JVM service. `COMPOSE_PARALLEL_LIMIT=1` for native builds is intentional.
- Keep services thin: one controller, an in-memory cache, health, and instrumentation. Do not add enterprise layering.
- Treat the threading models (platform, virtual, reactive) as distinct; never wrap blocking calls and call it reactive.
