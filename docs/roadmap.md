---
layout: default
title: Roadmap
permalink: /docs/roadmap
---

# Roadmap

This page lists what is planned, why, and when an item counts as done. The order shows the priority. It contains no dates.

A change to what is measured, or how, needs a [decision record](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/) before it is implemented.

## Next

These items complete or correct what already exists.

| Item | Reason | Done when |
|------|--------|-----------|
| Publish verified results | The [published figures](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#results-17052026) predate the parity contract and the verification | Both tests of the [procedure](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#procedure) are published for every endpoint, with their evidence |
| Limit published ports | The ports of the services and the observability stack are open on all network interfaces | All ports are bound to the loopback interface by default, and a test checks it |
| Provision Grafana dashboards | Data sources are provisioned, but each user has to build the queries | A new installation shows a comparison of services and the details of one service |

## Later

These items extend the benchmark and its control plane.

| Item | Reason | Done when |
|------|--------|-----------|
| Detect regressions between runs | A version update can change a result without notice | Two verified runs from the same host can be compared, and differences above the normal spread are reported |
| Separate the load generator | It shares CPU time and memory bandwidth with the services ([ADR-0011](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0011-run-on-one-host-with-compose)) | A run with the load generator on a second host is documented, and its difference from a run on one host is known |
| Vary the work | All endpoints return one small value over HTTP/1.1 | Larger payloads and HTTP/2 are available as separate tests, with the same parity checks |
| Add services | .NET (ASP.NET Core minimal APIs) and Node.js (Fastify) come first: two widely used platforms that are missing, one with both a JIT and an ahead-of-time build, the other with a single event loop. A Rust framework and FastAPI may follow, for a language without garbage collection and another Python model | Each new service passes the [parity checks](https://george-c-odes.github.io/Observability-Benchmarking/docs/adding-a-service) |
| User accounts and roles | The orchestrator has one shared token, which is sufficient only on a local machine | The orchestrator accepts OpenID Connect tokens, for example from Keycloak, enforces roles itself, and records who ran each command |
| Mobile app | Long benchmarks can be followed, started, and stopped away from the host | The app uses the orchestrator's API directly, without the dashboard |

The mobile app depends on user accounts, an encrypted connection, and a narrower interface than command text. Until then, the orchestrator remains reachable from the local machine only.

## Under consideration

These items have a cost that is not justified yet.

| Item | What would justify it |
|------|-----------------------|
| Kubernetes | A question that Compose cannot answer, such as the behavior with several replicas or under a scheduler |
| Energy use | A host with a reliable power measurement for each container |

## Not planned

- **A ranking of frameworks by overall quality.** The benchmark measures throughput, latency, and resource use for one small task.
- **Results without telemetry as a separate category.** The project measures instrumented services.
- **Operation as a public service.** The environment is designed for a development host.

Proposals are welcome as [issues](https://github.com/George-C-Odes/Observability-Benchmarking/issues).
