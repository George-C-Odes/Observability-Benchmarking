import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { findDocker } from '../ci/django-image-smoke.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Fixed install locations, so that PATH cannot substitute another executable.
export const gitLocations = process.platform === 'win32'
  ? [String.raw`C:\Program Files\Git\cmd\git.exe`]
  : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'];

// Only these variables are copied: a container's environment can also hold credentials.
const telemetrySetting = /^(QUARKUS_)?OTEL_(TRACES_SAMPLER(_ARG)?|METRIC_EXPORT_INTERVAL|(BSP|BLRP)_(SCHEDULE_DELAY|MAX_QUEUE_SIZE|MAX_EXPORT_BATCH_SIZE))=/;

export function run(executable, args, cwd = root) {
  const { status, stdout } = spawnSync(executable, args, { cwd, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return status === 0 ? stdout.trim() : null;
}

export function describeContainer(details, startedAt) {
  const settings = details.Config.Env.filter((entry) => telemetrySetting.test(entry)).toSorted((a, b) => a.localeCompare(b));
  return {
    id: details.Id,
    image: details.Config.Image,
    imageId: details.Image,
    cpus: details.HostConfig.NanoCpus / 1e9,
    memoryMb: details.HostConfig.Memory / 1024 ** 2,
    cpuset: details.HostConfig.CpusetCpus,
    // A container that started later is not the one that was measured.
    measured: Date.parse(details.State.StartedAt) / 1000 <= startedAt,
    telemetry: Object.fromEntries(settings.map((entry) => entry.split(/=(.*)/s, 2))),
  };
}

// New files count, because an image can contain them. Published runs do not affect a build, and neither
// does the selection of targets: it changes between runs, and each measurement records its own address.
export function hasUncommittedChanges(git, execute = run) {
  const ignored = [':(exclude)results/published', ':(exclude)config/benchmark-targets.txt'];
  const changes = execute(git, ['status', '--porcelain', '--untracked-files=normal', '--', '.', ...ignored]);
  return changes === null ? null : changes !== '';
}

// The commit, marked if the working tree differs from it. Null if Git cannot tell.
export function describeSource(git = gitLocations.find((location) => existsSync(location)), execute = run) {
  const commit = git ? execute(git, ['rev-parse', 'HEAD']) : null;
  const changed = commit ? hasUncommittedChanges(git, execute) : null;
  if (changed === null) return null;
  return changed ? `${commit}-dirty` : commit;
}

// Returns null for what cannot be determined; a missing detail must not stop the comparison.
export function readEnvironment(services, startedAt, execute = run) {
  const git = gitLocations.find((location) => existsSync(location));
  const docker = findDocker();
  const containers = {};
  for (const service of services) {
    const output = execute(docker, ['container', 'inspect', service]);
    containers[service] = output ? describeContainer(JSON.parse(output)[0], startedAt) : null;
  }
  return {
    commit: git ? execute(git, ['rev-parse', 'HEAD']) : null,
    uncommittedChanges: git ? hasUncommittedChanges(git, execute) : null,
    docker: execute(docker, ['version', '--format', '{{.Server.Version}}']),
    host: { cpu: os.cpus()[0]?.model.trim() ?? null, threads: os.cpus().length, memoryGb: Math.round(os.totalmem() / 1024 ** 3), os: `${os.type()} ${os.release()}` },
    containers,
  };
}
