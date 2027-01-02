---
layout: default
title: "ADR-0011: Run the benchmark on one host with Docker Compose"
permalink: /docs/adr/0011-run-on-one-host-with-compose
---

# ADR-0011: Run the benchmark on one host with Docker Compose

- Status: Accepted
- Date: 2027-01-02

This record documents a decision that has been in effect since the first implementation of the project.

## Context and Problem Statement

The benchmark consists of 25 services, a load generator, and six observability components. Load tests are often run with the load generator and the system under test on separate machines, and production systems often run on Kubernetes. On what platform should this benchmark run?

## Decision Drivers

- A reader should be able to repeat a measurement with one machine and without cloud costs.
- The platform must enforce equal CPU and memory limits.
- The comparison concerns frameworks, not networks or schedulers.

## Considered Options

- Docker Compose on one host
- Kubernetes on one host
- Separate hosts for load generation, services, and observability

## Decision Outcome

Chosen option: **Docker Compose on one host**, because it enforces the limits that the comparison requires and needs only Docker.

Each service has the same limits, 2 CPUs and 832 MB in the default configuration. Profiles select which groups of containers run. Two settings, `CORES_PRIMARY` and `CORES_SECONDARY`, can assign the services and most of the supporting containers to different CPUs.

### Consequences

- Good, because the whole environment is defined in the `compose` directory and can be reviewed there.
- Good, because requests do not leave the host, so network hardware does not influence the comparison.
- Bad, because the load generator, the collector, and the storage components compete with the service under test for cores, CPU caches, and memory bandwidth. Absolute figures are therefore specific to the host.
- Bad, because the results do not describe behavior under a scheduler, with several replicas, or over a real network.
- Neutral, because only results from the same host with the same settings are compared. The effect applies to every service, although it need not be equal for all.

### Confirmation

The `parity` group of the [integration tests](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/integration-tests/README.md) compares the limits of each running container with `compose/.env`. A [verified run](https://george-c-odes.github.io/Observability-Benchmarking/docs/adr/0006-verify-results-with-server-side-telemetry) records the host, the Docker version, and the limits.

## Pros and Cons of the Options

### Kubernetes on one host

- Good, because it is closer to a production platform.
- Bad, because its control plane uses resources on the same host, and it adds a layer to each explanation of a result.

### Separate hosts for load generation, services, and observability

- Good, because the load generator and the storage components would not influence the service.
- Bad, because it requires several equal machines and a controlled network, which most readers do not have.
