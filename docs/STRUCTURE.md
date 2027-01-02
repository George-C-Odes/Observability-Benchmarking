# Repository Structure

| Directory | Content |
|-----------|---------|
| `.apm/` | Source of the instructions and skills for coding agents. `.agents/`, `.claude/`, `.codex/`, `.cursor/`, and `.github/instructions/` are generated from it, see the [agent kit](AGENT_KIT.md) |
| `.github/` | Workflows, composite actions, and their [documentation](../.github/AUTOMATION.md) |
| `.run/` | Run configurations of IntelliJ IDEA. The dashboard offers the Docker commands among them |
| `compose/` | Docker Compose files and `.env` with all settings |
| `config/` | [Configuration](../config/README.md) of the observability stack, and the benchmark endpoints |
| `data/` | Files that containers write on the host, such as the data of Loki. Only the directories are tracked |
| `docs/` | Source of the [documentation site](README.md), guides, and decision records |
| `integration-tests/` | [Tests](../integration-tests/README.md) of the running stack, including parity |
| `results/` | [Benchmark results](../results/README.md) and the rules for their publication |
| `scripts/` | [Helpers](../scripts/README.md) for result verification, versions, generated documentation, coverage, scanners, and CI |
| `services/` | The [services under test](../services/README.md) |
| `utils/` | [Load generator](../utils/wrk2/README.md), [orchestrator](../utils/orchestrator/README.md), and [dashboard](../utils/nextjs-dash/README.md) |

## Services

```text
services/
├── go/fiber
├── java/
│   ├── spring/       jvm/{netty,tomcat}, native/{netty,tomcat}
│   ├── quarkus/      jvm, native
│   ├── micronaut/    jvm, native
│   ├── helidon/      se/{jvm,native}, mp/{jvm,native}
│   ├── spark/        jvm
│   ├── javalin/      jvm
│   ├── dropwizard/   jvm
│   ├── vertx/        jvm
│   └── pekko/        jvm
└── python/django/gunicorn/   WSGI, ASGI, common
```

Each service contains its source, tests, Dockerfile, and a generated README. Native modules build the source of the corresponding JVM module.

## Compose files

| File | Profiles | Content |
|------|----------|---------|
| `docker-compose.yml` | `SERVICES` | Services under test. It includes the other two files |
| `obs.yml` | `OBS` | Observability stack |
| `utils.yml` | `CONTROL`, `RAIN_FIRE` | Dashboard, orchestrator, and load generator |

## Generated files

`scripts/readmes/render-readmes.manifest.json` lists the generated documents and their templates. Versions in build files are copied from `compose/.env` by `scripts/versions/sync-framework-versions.mjs`.
