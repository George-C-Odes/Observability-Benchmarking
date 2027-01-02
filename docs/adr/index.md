---
layout: default
title: Architecture Decisions
permalink: /docs/adr/
---

# Architecture Decisions

These records explain the decisions that determine what this benchmark measures, and why its results are comparable. They use the [MADR](https://adr.github.io/madr/) format: each record states the problem, the options considered, the outcome, and its consequences.

Start with [ADR-0002](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0002-define-benchmark-parity) for the scope of the comparison and [ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry) for the evidence behind a published figure.

| Record | Decision | Status | Date |
|--------|----------|--------|------|
| [ADR-0001](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0001-record-architecture-decisions) | Record architecture decisions | Accepted | 2027-01-01 |
| [ADR-0002](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0002-define-benchmark-parity) | Define benchmark parity as equal work | Accepted | 2027-01-01 |
| [ADR-0003](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0003-use-one-telemetry-contract) | Use one telemetry contract for every service | Accepted | 2027-01-01 |
| [ADR-0004](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0004-document-framework-tuning) | Allow framework tuning and document it | Accepted | 2027-01-01 |
| [ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss) | Report telemetry loss instead of hiding it | Accepted | 2027-01-01 |
| [ADR-0006](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry) | Verify load-generator results with server-side telemetry | Accepted | 2027-01-01 |
| [ADR-0007](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0007-separate-warm-up-and-measurement) | Separate warm-up from measurement | Accepted | 2027-01-01 |
| [ADR-0008](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0008-measure-at-a-sustainable-rate) | Measure latency at a sustainable rate | Accepted | 2027-01-02 |

To propose a decision, copy the structure of an existing record, use the next number, and set its status to Proposed. An accepted record is superseded by a new one instead of being rewritten.
