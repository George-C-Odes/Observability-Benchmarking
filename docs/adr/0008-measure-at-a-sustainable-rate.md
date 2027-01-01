---
layout: default
title: "ADR-0008: Measure latency at a sustainable rate"
permalink: /docs/adr/0008-measure-at-a-sustainable-rate
---

# ADR-0008: Measure latency at a sustainable rate

- Status: Proposed
- Date: 2027-01-01

## Context and Problem Statement

The target rate of 120,000 requests per second exceeds the capacity of every service, so each test measures maximum throughput under overload. In this state, the latency reported by wrk2 mainly reflects the length of the test, because requests wait behind a growing backlog. Services also discard spans ([ADR-0005](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0005-report-telemetry-loss)). Should the benchmark report a second figure for operation below saturation?

## Decision Drivers

- Production services are normally operated below saturation.
- Latency should be comparable between services.
- The additional run time should be proportionate.

## Considered Options

- An additional test at one fixed rate for all services
- An additional test at a share of each service's maximum
- A search for the highest rate that meets a latency objective
- Maximum throughput only

## Decision Outcome

Proposed option: **an additional test at one fixed rate for all services**. At the same rate, every service performs the same work and can deliver all of its spans, so that latency, CPU use, and memory use become directly comparable. A rate of 5,000 requests per second would suit all services except Django, which would be reported separately.

This record is a proposal. It takes effect when its status changes to Accepted.

### Consequences

- Good, because CPU time for each request becomes a measure of efficiency that saturation cannot provide.
- Good, because the scripts already support it through `WRK_RATE`.
- Bad, because it adds about 7 minutes for each endpoint and iteration.

## Pros and Cons of the Options

### An additional test at a share of each service's maximum

- Good, because every service is tested at a similar relative load.
- Bad, because the amount of work differs, so latency and CPU use are not directly comparable.

### A search for the highest rate that meets a latency objective

- Good, because the result answers a practical capacity question.
- Bad, because it requires many runs for each endpoint and depends on the chosen objective.

### Maximum throughput only

- Good, because it needs no additional run time.
- Bad, because the results contain no meaningful latency figure.
