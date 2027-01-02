---
layout: default
title: "ADR-0007: Separate warm-up from measurement"
permalink: /docs/adr/0007-separate-warm-up-and-measurement
---

# ADR-0007: Separate warm-up from measurement

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

Earlier runs measured from the first request. A JVM service compiles its code during that time, so the average combined two different states, and the effect was larger for frameworks that take longer to compile. How long must the warm-up be, and what does a published measurement consist of?

## Decision Drivers

- The measurement must describe a steady state.
- All services need the same procedure, including those that need no warm-up.
- The duration must follow from a measurement, not from a convention.

## Considered Options

- A separate warm-up with a discarded result
- One longer measurement that includes the warm-up
- A warm-up that ends when throughput is stable

## Decision Outcome

Chosen option: **a separate warm-up with a discarded result**. A published run uses a warm-up of 180 seconds, a measurement of 180 seconds, and three iterations. The median is reported together with the spread between iterations.

Cold services were measured under saturation with 200 connections on 2027-01-01:

| Service | Observation |
|---------|-------------|
| Spring Tomcat, virtual threads | Stable after about 45 seconds |
| Dropwizard, platform threads | 2,926 requests per second after 75 seconds, about 11,600 after 150 seconds, stable from then on |
| Spring Tomcat, platform threads | Still increasing when the test ended after 120 seconds |

A warm-up of 60 seconds, as first considered, would therefore have measured some services during compilation.

After the warm-up and after the measurement, the script waits for 30 seconds without load. This covers two export intervals of 15 seconds, so that the telemetry of one phase is not attributed to the next.

### Consequences

- Good, because results no longer depend on compilation speed.
- Good, because the spread shows whether a result is stable.
- Bad, because one test of all 33 endpoints takes about 12 hours, and [ADR-0008](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0008-measure-at-a-sustainable-rate) requires two.
- Bad, because startup behavior, which matters for short-lived processes, is not represented.

### Confirmation

`verify-run.mjs` marks a run as not publishable if its warm-up, duration, or number of iterations is below these values, if the repository had uncommitted changes or was at another commit when the run started, or if a container was replaced after the run. The defaults in `compose/.env` are shorter and intended for a quick check.

## Pros and Cons of the Options

### One longer measurement that includes the warm-up

- Good, because it is simpler to run.
- Bad, because the effect of the warm-up is reduced but not removed, and remains different for each framework.

### A warm-up that ends when throughput is stable

- Good, because it would save time for services that stabilize quickly.
- Bad, because the criterion itself needs tuning, and services would receive different amounts of load before the measurement.
