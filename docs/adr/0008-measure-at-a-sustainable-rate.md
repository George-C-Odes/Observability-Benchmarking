---
layout: default
title: "ADR-0008: Measure latency at a sustainable rate"
permalink: /docs/adr/0008-measure-at-a-sustainable-rate
---

# ADR-0008: Measure latency at a sustainable rate

- Status: Accepted
- Date: 2027-01-02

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

Chosen option: **an additional test at one fixed rate for all services**. At the same rate, every service performs the same work and delivers all of its spans, so that latency, CPU use, and memory use become directly comparable.

The rate is **3,000 requests per second**, and 300 for Django. Django is compared only with itself.

The rate follows from the slowest service, because it must leave every service below saturation. Spring Netty as a native image had the lowest throughput in the earlier results, apart from Django. Trial measurements on 2027-01-02 with 200 connections and 2 CPUs:

| Service | Rate | CPU in use | CPU per request | wrk2 p50 | wrk2 p99 |
|---------|------|------------|-----------------|----------|----------|
| Spring Netty, native | 5,000 | 94% | 0.38 ms | 153.7 ms | 681.5 ms |
| Spring Netty, native | 4,000 | 77% | 0.39 ms | 3.4 ms | 199.2 ms |
| Spring Netty, native | 3,000 | 63% | 0.43 ms | 4.0 ms | 23.4 ms |
| Helidon MP, native | 5,000 | 64% | 0.26 ms | 1.5 ms | 9.7 ms |
| Helidon MP, native | 3,000 | 56% | 0.38 ms | 1.5 ms | 8.1 ms |
| Go | 5,000 | 26% | 0.11 ms | 1.1 ms | 4.2 ms |
| Go | 3,000 | 23% | 0.15 ms | 1.1 ms | 4.2 ms |
| Django, platform | 300 | 30% | 1.99 ms | 6.8 ms | 34.0 ms |
| Django, reactive | 300 | 60% | 3.97 ms | 179.2 ms | 484.6 ms |

The proposal had assumed a rate of 5,000. At that rate, the slowest service still answered every request, but it was close to its CPU limit and requests were already waiting. Every test in the table delivered 100% of its spans.

CPU time and memory are measured from outside, in the same way for every language: Alloy reads them from the process list of the host and assigns them to containers. In a test of two services, the CPU time differed from Docker's own counter by 0.01 seconds in 9 and 15 seconds.

### Consequences

- Good, because CPU time for each request becomes a measure of efficiency that saturation cannot provide.
- Good, because peak memory is taken from recorded data instead of a screenshot.
- Good, because the scripts already support it through `WRK_RATE`.
- Bad, because it adds about 7 minutes for each endpoint and iteration, which doubles the time of a full run to about 24 hours.
- Bad, because CPU time for each request includes the fixed cost of a running service, which weighs more at a low rate. It also includes up to 45 seconds without load before and after the measurement, because the last sample arrives later; in the trials of 30 seconds, this was at most 4.3% of the CPU time, which corresponds to less than 1% for a measurement of 180 seconds. Values from different rates must not be compared.

### Confirmation

`verify-run.mjs` shows the latency of wrk2 only if every iteration reached the target rate, and reports CPU time for each request, the share of the CPU limit in use, and peak memory. A share above about 70% means that the rate is too high for that service: at 77%, the slowest service already had a p99 more than eight times as high as at 63%. A result is marked as not publishable if its target rate is not the one decided here for that service, or if the service did not reach its fixed rate.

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
