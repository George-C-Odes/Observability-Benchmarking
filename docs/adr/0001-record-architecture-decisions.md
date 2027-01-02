---
layout: default
title: "ADR-0001: Record architecture decisions"
permalink: /docs/adr/0001-record-architecture-decisions
---

# ADR-0001: Record architecture decisions

- Status: Accepted
- Date: 2027-01-01

## Context and Problem Statement

The value of this project depends on whether its comparisons are fair. Many choices that affect fairness, such as sampling rates, thread counts, or the handling of lost telemetry, are not visible in the results. How should these choices be documented, so that a reader can assess them and a contributor does not reverse them by accident?

## Decision Drivers

- A reader must be able to find the reason for a choice without reading the code or the pull request history.
- Superseded decisions must remain available, because older results were produced under them.
- The format should be familiar and need no tooling.

## Considered Options

- Architecture Decision Records in the MADR format
- A single methodology document
- Pull request descriptions

## Decision Outcome

Chosen option: **Architecture Decision Records in the [MADR](https://adr.github.io/madr/) format**, because each record states one decision with its alternatives and consequences, and keeps its history when it is replaced.

Records are stored in `docs/adr`, numbered in order, and published with the documentation. An accepted record is not rewritten when the decision changes: a new record supersedes it, and its status links to the successor.

### Consequences

- Good, because the reasoning is reviewed together with the change that it justifies.
- Good, because the methodology page can describe the current procedure and link to the reasons.
- Bad, because a decision and its implementation can drift apart. Records therefore name the check that enforces them, where one exists.

## Pros and Cons of the Options

### A single methodology document

- Good, because everything is in one place.
- Bad, because rejected alternatives and earlier decisions are lost with each edit.

### Pull request descriptions

- Good, because they need no extra work.
- Bad, because they are difficult to find and describe a change, not the resulting rule.
