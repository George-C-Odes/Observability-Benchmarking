---
layout: default
title: "ADR-0004: Allow framework tuning and document it"
permalink: /docs/adr/0004-document-framework-tuning
---

# ADR-0004: Allow framework tuning and document it

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

Frameworks use threads in different ways. A servlet container needs more threads than CPUs, because a blocked thread must not idle a CPU. An event loop performs best with about one thread for each CPU. How much tuning is acceptable before a comparison favors the framework that received the most attention?

## Decision Drivers

- No framework should be handicapped by a setting that does not suit its design.
- Tuning must be visible to the reader.
- Settings should follow the CPU limit, so that changing the limit does not invalidate them.

## Considered Options

- Tuning with a documented reason for each difference
- No tuning
- Unrestricted tuning by framework experts

## Decision Outcome

Chosen option: **tuning with a documented reason for each difference**. The [tuning register](https://george-c-odes.github.io/Observability-Benchmarking/docs/benchmarking#tuning-register) is the only place that lists these differences. A setting that is not in the register must be the same for comparable services.

Where a setting has a measurable effect, the choice is based on a measurement: two event loops instead of 16 raised the throughput of Vert.x from 36,300 to 51,314 requests per second.

### Consequences

- Good, because a reader can challenge a specific setting.
- Good, because event-loop counts derive from `CORES_LIMIT` and remain appropriate for other limits.
- Bad, because the register depends on review. A tuning difference that nobody lists is not detected automatically, except for event-loop counts, which a unit test compares with the CPU limit.

## Pros and Cons of the Options

### No tuning

- Good, because it requires no judgment.
- Bad, because some defaults are derived from the host's CPUs instead of the container's limit.

### Unrestricted tuning by framework experts

- Good, because each framework shows its best result.
- Bad, because results would depend on the effort spent on each framework.
