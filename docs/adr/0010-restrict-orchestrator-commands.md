---
layout: default
title: "ADR-0010: Restrict the orchestrator to allowlisted Docker commands"
permalink: /docs/adr/0010-restrict-orchestrator-commands
---

# ADR-0010: Restrict the orchestrator to allowlisted Docker commands

- Status: Accepted
- Date: 2027-01-02

This record documents a decision that has been in effect since the orchestrator was introduced.

## Context and Problem Statement

The dashboard starts and stops services, builds images, and runs benchmarks. A browser cannot do this, so the orchestrator, a separate service, runs Docker commands through the Docker socket of the host. Access to that socket is equivalent to administrative access to the host. Which operations should the orchestrator accept, and in what form?

## Decision Drivers

- A request must not be able to run an arbitrary program or shell expression.
- The commands should be the ones that a developer runs by hand, so that a result can be reproduced without the dashboard.
- New build and run configurations should be available without a change to the orchestrator.

## Considered Options

- Command strings, validated against an allowlist and executed without a shell
- One API operation for each supported action
- A Docker API proxy that filters requests

## Decision Outcome

Chosen option: **command strings, validated against an allowlist and executed without a shell**. The dashboard offers the run configurations of the repository as commands, and the same text can be used in a terminal.

The policy has the following layers:

1. **Network.** The ports of the dashboard and the orchestrator are published on the loopback interface only. Requests with an unexpected `Host` header are rejected, which prevents DNS rebinding.
2. **Authentication.** Running a command, changing a configuration file, and reading the environment file require a bearer token. The orchestrator hides the token in the environment file that it returns, so the settings page does not pass it to the browser.
3. **Form.** The command is split into tokens. It must start with `docker`, and shell operators and the options that select another Docker host or configuration are rejected.
4. **Allowlist.** Each command group (`compose`, `buildx`, `builder prune`, and read-only commands) has a list of permitted subcommands, and each subcommand has a list of permitted options and arguments. Everything else is rejected. Files and build contexts must be local paths inside the workspace. Options that push images, write files, or pass secrets or additional privileges to a build are not on the lists. `buildx bake` and `buildx create` are not permitted, because a file or a remote endpoint determines their effect.
5. **Execution.** The token list is passed to `ProcessBuilder`, so no shell interprets it. One job runs at a time.
6. **Container.** The orchestrator runs as a non-root user without Linux capabilities and with a read-only root file system. Source directories are mounted read-only; `compose` and `config` are writable, because the dashboard edits them.

### Consequences

- Good, because a command in a log entry can be copied and run by hand.
- Good, because a run configuration in `.run` becomes available in the dashboard without further code.
- Bad, because the allowlist restricts the form of a command, not its effect. A permitted `docker compose up` applies whatever the Compose files define, and `compose` is writable. **Whoever holds the token controls Docker on the host.**
- Bad, because an allowlist for a command line must be maintained as the Docker CLI changes.
- Neutral, because the token has a default value, most read operations need no token, and the dashboard has no login. This is acceptable only while the ports are bound to the loopback interface.

The design is suitable for a local development host. It is not suitable for a shared or remote environment, which would need user authentication and an interface without direct command input.

### Confirmation

Unit tests in [`utils/orchestrator`](https://github.com/George-C-Odes/Observability-Benchmarking/tree/main/utils/orchestrator) cover accepted and rejected commands, workspace paths, host validation, and authentication. One of them checks that the policy accepts every run configuration that the dashboard offers. [`compose-policy.test.mjs`](https://github.com/George-C-Odes/Observability-Benchmarking/blob/main/scripts/ci/compose-policy.test.mjs) lists the orchestrator's access to the Docker socket as an approved exception.

## Pros and Cons of the Options

### One API operation for each supported action

- Good, because it has the smallest attack surface and typed parameters.
- Bad, because each new action requires changes in the orchestrator and the dashboard.
- Bad, because the relation to the command line that a developer would use is hidden.

### A Docker API proxy that filters requests

- Good, because existing proxies can restrict access by API endpoint.
- Bad, because creating a container with a host mount and creating a harmless one use the same endpoint, so the filter would not separate them.
- Bad, because Compose and Buildx are clients with their own logic, which would have to be replaced.
