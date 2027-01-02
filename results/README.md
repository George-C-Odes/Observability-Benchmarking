# Results

Every figure published in this repository or on its website must be traceable to a run in this directory. [ADR-0006](../docs/adr/0006-verify-results-with-server-side-telemetry.md) defines which results may be published.

## Layout

- `benchmarks/<run-id>/` holds local runs and is not tracked by Git.
- `published/<run-id>/` holds the runs behind published figures. Create it with the first published run.

`<run-id>` is the start time of the run, `YYYYMMDD_HHMMSS`.

| File | Written by | Content |
|------|------------|---------|
| `run.json` | `benchmark.sh` | Load settings and the commit under test |
| `measurements.ndjson` | `benchmark.sh` | Time window, log name, and exit code of each measurement, and the length of its warm-up |
| `*.log` | wrk2 | Original output, one file for each measurement |
| `summary.json` | `verify-run.mjs` | All evidence, environment details, and verdicts |
| `summary.md` | `verify-run.mjs` | The same results as tables |

The environment details include the commit, host, Docker version, and for each service the image ID, resource limits, and the telemetry settings in its environment.

## Publishing a run

1. Commit all changes except the selection in `config/benchmark-targets.txt`, which does not need a commit. Then run the benchmark with the protocol in [ADR-0007](../docs/adr/0007-separate-warm-up-and-measurement.md). The commands are in the [wrk2 guide](../utils/wrk2/README.md#verifying-a-run).
2. Run `node scripts/benchmarks/verify-run.mjs` before restarting any service and before the next commit. Keep this summary: a later check overwrites it and marks the run as not publishable, because it can no longer confirm the commit and the containers.
3. Publish only rows marked as publishable. Repeat a run that contains other verdicts after finding the cause.
4. Copy the run directory to `results/published/` and commit it.
5. Update the result tables from `summary.md` and link to the run. Do not combine rows from runs with different settings.

Store screenshots in [`docs/images/screenshots`](../docs/images/README.md).
