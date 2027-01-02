---
layout: default
title: "ADR-0002: Define benchmark parity as equal work"
permalink: /docs/adr/0002-define-benchmark-parity
---

# ADR-0002: Define benchmark parity as equal work

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

The benchmark compares 25 services with 33 endpoints, written in Java, Go, and Python. A review on 2026-12-30 found 13 differences in the work that the services performed. One framework traced 10% of its requests after an upgrade while the others traced all of them, and another created two spans for each request. What exactly must be equal for a comparison to be fair, and how is that maintained?

## Decision Drivers

- A difference in throughput must come from the framework and runtime, not from a difference in work.
- Each framework must be used in a way that its maintainers would consider reasonable.
- Framework upgrades change defaults without notice, so the rule must be checked by a test.

## Considered Options

- Equal work, with documented tuning for each framework
- Identical configuration for all frameworks
- The default configuration of each framework

## Decision Outcome

Chosen option: **equal work, with documented tuning for each framework**, because it is the only option that compares the same task while allowing for different concurrency models.

### Scope

| Area | Must be equal | May differ |
|------|---------------|------------|
| Request | Route semantics, query parameters, one cache read, valid JSON string as the body | Threading model, which is the subject of the comparison |
| Telemetry | Signals, sampling, spans for each request, HTTP metrics and attribute names, batching ([ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract)) | Instrumentation mechanism: agent, SDK, or framework extension |
| Resources | CPU, memory, CPU set, file descriptors, network | Image contents and size |
| Runtime | Heap limits and garbage collector for the JVM and native services | Thread counts, event loops, and language-specific settings ([ADR-0004](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0004-document-framework-tuning)) |
| Load | Connections, target rate, warm-up, duration ([ADR-0007](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0007-separate-warm-up-and-measurement)) | Nothing |

Startup time, build time, developer experience, and behavior with databases or remote calls are outside the scope of the comparison.

### Consequences

- Good, because a violation can be detected by comparing each service with one contract.
- Good, because a deviation that cannot be removed is listed with its reason instead of being hidden.
- Bad, because equal telemetry prevents a framework from benefiting from a lighter default instrumentation. The results describe instrumented services only.

### Confirmation

The `parity` group of the [integration tests](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/integration-tests/README.md) sends requests to every service and compares responses, spans, metrics, logs, and container settings with [`parity.json`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/integration-tests/parity.json). Each accepted deviation is an entry in that file. There is currently one: Helidon MP emits the older HTTP attribute names and has no setting to change them.

## Pros and Cons of the Options

### Identical configuration for all frameworks

- Good, because it is easy to state and to verify.
- Bad, because the same thread count suits a servlet container and harms an event loop. With 16 event loops instead of 2 on two CPUs, Vert.x served 29% and Quarkus (reactive) 42% fewer requests.

### The default configuration of each framework

- Good, because it reflects what a new user experiences.
- Bad, because defaults differ in the work performed, for example in the share of requests that is traced.
