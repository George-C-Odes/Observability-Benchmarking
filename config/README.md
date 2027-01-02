# Configuration

| Path | Content |
|------|---------|
| `alloy/config.alloy` | Collection and forwarding of all telemetry |
| `grafana/grafana.ini` | Grafana settings |
| `grafana/datasources/datasource.yml` | Data sources, and the links between metrics, logs, traces, and profiles |
| `loki/`, `mimir/`, `tempo/`, `pyroscope/` | Settings of the storage components |
| `benchmark-targets.txt` | Endpoints for the load generator |

The Compose files in [`compose`](../compose/obs.yml) mount these files. Changes take effect after the container is recreated. The [architecture page](https://george-c-odes.github.io/Observability-Benchmarking/docs/architecture) describes how the components work together.

## Benchmark targets

`benchmark-targets.txt` contains one full URL per line, such as `http://quarkus-jvm:8080/hello/platform`. Blank lines and lines that start with `#` are ignored. Edit the file directly, or use the **Benchmark Targets** tab of the dashboard.
