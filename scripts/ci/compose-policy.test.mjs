import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { temporaryDirectory } from '../test-helpers.mjs';
import { findDocker } from './django-image-smoke.mjs';

// No scanner in this repository checks Compose files: Checkov does not support
// them. Every privilege that reaches the host needs an entry here, with a reason.
// The lists are exact, so a grant that is no longer used must be removed too.
const approvedHostAccess = {
  // The eBPF profiler reads every host process; the socket lists the containers to scrape.
  alloy: ['docker socket', 'pid: host', 'privileged'],
  // The control plane runs docker compose for the benchmark targets.
  orchestrator: ['docker socket'],
};

const root = fileURLToPath(new URL('../../', import.meta.url));
const composeFiles = readdirSync(path.join(root, 'compose')).filter((name) => /\.ya?ml$/.test(name)).map((name) => `compose/${name}`);

// CI runners ship Docker, so a missing CLI fails there and skips only locally.
function dockerCli() {
  try {
    return findDocker();
  } catch (error) {
    if (process.env.CI) throw error;
    return undefined;
  }
}
const docker = dockerCli();
const skip = docker ? false : 'The Docker CLI is required to resolve Compose files';

// Compose itself resolves includes, anchors, extends, defaults and short syntax.
// config reads files only; it needs no running daemon.
function resolve(file, env = {}) {
  const result = spawnSync(docker, ['compose', '--file', file, '--env-file', path.join(root, 'compose/.env'), '--profile', '*', 'config', '--format', 'json'],
    { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, `${file}: ${result.error?.message ?? result.stderr}`);
  return JSON.parse(result.stdout);
}

// The socket under any path, the Windows pipe, or a directory that contains the socket.
function exposesDockerSocket(source) {
  const normalized = path.posix.normalize(source.replaceAll('\\', '/')).replace(/(?<=.)\/$/, '');
  return /docker\.sock$|docker_engine$/.test(normalized) || ['/', '/var', '/var/run', '/run'].includes(normalized);
}

// Host paths a service receives: bind mounts, local volumes bound to a host
// path, and the files behind its secrets and configs.
function hostSources(service, config) {
  const mounts = (service.volumes ?? []).map((volume) => (volume.type === 'volume' ? config.volumes?.[volume.source]?.driver_opts?.device : volume.source));
  const files = ['secrets', 'configs'].flatMap((kind) => (service[kind] ?? []).map(({ source }) => config[kind]?.[source]?.file));
  return [...mounts, ...files].filter(Boolean);
}

// Sharing a namespace or the volumes of another service or container also shares
// its access to the host, so each reference is a grant of its own.
function sharedAccess(service) {
  const namespaces = ['pid', 'ipc', 'network_mode', 'userns_mode', 'uts', 'cgroup']
    .filter((key) => /^(?:host$|service:|container:)/.test(service[key] ?? '')).map((key) => `${key}: ${service[key]}`);
  return [...namespaces, ...(service.volumes_from ?? []).map((source) => `volumes_from: ${source}`)];
}

function buildAccess(build) {
  const grants = (build?.entitlements ?? []).map((entitlement) => `build entitlement: ${entitlement}`);
  if (build?.privileged) grants.push('build privileged');
  if (build?.network === 'host') grants.push('build network: host');
  return grants;
}

const usesDevices = (service) => [service.devices, service.device_cgroup_rules, service.gpus, service.deploy?.resources?.reservations?.devices]
  .some((devices) => devices?.length);

function hostAccess(service, config) {
  const grants = [...sharedAccess(service), ...buildAccess(service.build), ...(service.cap_add ?? []).map((capability) => `cap_add: ${capability}`)];
  const hooks = [...(service.post_start ?? []), ...(service.pre_stop ?? [])];
  if (service.privileged || hooks.some((hook) => hook.privileged)) grants.push('privileged');
  if (usesDevices(service)) grants.push('devices');
  if (service.security_opt?.some((option) => /unconfined|label.disable/.test(option))) grants.push('unconfined');
  if (service.use_api_socket || hostSources(service, config).some(exposesDockerSocket)) grants.push('docker socket');
  return grants.toSorted((a, b) => a.localeCompare(b));
}

// Compose can pull the image of a service that has a build section too, unless
// its pull policy rules that out; the default policy tries a pull first.
const mayPull = (service) => !service.build || !['never', 'build'].includes(service.pull_policy);
// Every image Compose can pull for a service: its own, those it mounts as
// volumes, and those its build reads as extra contexts.
function pulledImages(service) {
  const volumes = (service.volumes ?? []).filter(({ type }) => type === 'image').map(({ source }) => source);
  const contexts = Object.values(service.build?.additional_contexts ?? {}).filter((context) => context.startsWith('docker-image://'))
    .map((context) => context.slice('docker-image://'.length));
  return [...(mayPull(service) ? [service.image] : []), ...volumes, ...contexts];
}
const isPinned = (image) => /^[^@\s]+:(?!latest@)[^:/@\s]+@sha256:[a-f0-9]{64}$/.test(image ?? '');

test('only approved Compose services reach the host, and every pulled image is pinned by digest', { skip }, () => {
  const services = new Map();
  for (const file of composeFiles) {
    const config = resolve(file);
    for (const [name, service] of Object.entries(config.services)) {
      services.set(name, service);
      assert.deepEqual(hostAccess(service, config), approvedHostAccess[name] ?? [],
        `${file}: ${name} host access differs from approvedHostAccess in scripts/ci/compose-policy.test.mjs`);
      for (const image of pulledImages(service)) {
        assert.ok(isPinned(image), `${file}: ${name} must pin ${image} as name:version@sha256:digest; only an image built here with pull_policy: never is exempt`);
      }
    }
  }
  for (const name of Object.keys(approvedHostAccess)) assert.ok(services.has(name), `${name} no longer exists: remove its approval`);
  assert.ok([...services.values()].some((service) => !service.build), 'Expected the observability stack to pull images');
});

// In the orchestrator's container, only HOST_REPO leads to the repository on the host.
test('HOST_REPO is optional, and redirects every repository mount', { skip }, () => {
  const file = 'compose/docker-compose.yml';
  const local = resolve(file, { HOST_REPO: '' });
  const redirected = resolve(file, { HOST_REPO: '/host/repo' });
  const binds = (config) => Object.entries(config.services).flatMap(([name, { volumes = [] }]) => volumes
    .filter(({ type, source }) => type === 'bind' && !exposesDockerSocket(source)).map(({ source }) => ({ name, source })));
  const expected = binds(local);
  assert.ok(expected.length > 0);
  for (const [index, { name, source }] of binds(redirected).entries()) {
    const [, folder] = source.match(/^\/host\/repo(\/.+)/) ?? assert.fail(`${name}: mount ${source} from \${HOST_REPO:-..}`);
    assert.ok(expected[index].source.replaceAll('\\', '/').endsWith(`${path.basename(root)}${folder}`), `${name}: ${expected[index].source}`);
  }
  const { container_name: container, environment } = redirected.services.orchestrator;
  assert.equal(environment.ORCH_CONTAINER_NAME, container);
});

// Without it, a Windows terminal and the orchestrator spell the same path differently.
// Compose then sees a changed service, and recreates its running container.
test('Compose converts Windows paths', () => {
  assert.match(readFileSync(path.join(root, 'compose/.env'), 'utf8'), /^COMPOSE_CONVERT_WINDOWS_PATHS: 1$/m);
});

test('every form of host access is recognized after Compose resolves it', { skip }, (t) => {
  const forms = {
    'privileged: true': 'privileged',
    'privileged: ${UNSET_BY_THIS_TEST:-true}': 'privileged',
    'post_start: [{ command: id, privileged: true }]': 'privileged',
    'pid: host': 'pid: host',
    'network_mode: host': 'network_mode: host',
    'ipc: host': 'ipc: host',
    'pid: "service:s0"': 'pid: service:s0',
    'ipc: "container:other"': 'ipc: container:other',
    'network_mode: "service:s0"': 'network_mode: service:s0',
    'volumes_from: [s0]': 'volumes_from: s0',
    'volumes_from: ["container:other:ro"]': 'volumes_from: container:other:ro',
    'secrets: [engine]': 'docker socket',
    'configs: [engine]': 'docker socket',
    'gpus: all': 'devices',
    'deploy: { resources: { reservations: { devices: [{ capabilities: [gpu] }] } } }': 'devices',
    'build: { context: ., privileged: true }': 'build privileged',
    'build: { context: ., network: host }': 'build network: host',
    'build: { context: ., entitlements: [security.insecure] }': 'build entitlement: security.insecure',
    'cap_add: [SYS_ADMIN]': 'cap_add: SYS_ADMIN',
    'devices: ["/dev/mem:/dev/mem"]': 'devices',
    'security_opt: ["seccomp:unconfined"]': 'unconfined',
    'volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]': 'docker socket',
    'volumes: ["/run/docker.sock:/tmp/engine"]': 'docker socket',
    'volumes: ["/var/run/:/host/run"]': 'docker socket',
    'volumes: ["/:/host:ro"]': 'docker socket',
    'volumes: [{ type: bind, source: /var/run/docker.sock, target: /engine }]': 'docker socket',
    'volumes: ["socket:/engine"]': 'docker socket',
    '<<: *socket': 'docker socket',
  };
  const safe = ['cap_drop: [ALL]', 'security_opt: ["no-new-privileges:true"]', 'network_mode: none', 'secrets: [plain]', 'build: { context: . }', 'volumes: ["./data:/data", "plain:/plain"]', 'privileged: false'];
  const lines = [...Object.keys(forms), ...safe].map((form, index) => `  s${index}:\n    image: example:1\n    ${form}\n`);
  const file = path.join(temporaryDirectory(t, 'compose-policy-'), 'compose.yml');
  writeFileSync(file, `name: fixture\nx-socket: &socket\n  volumes: ["/var/run/docker.sock:/engine"]\nservices:\n${lines.join('')}`
    + 'secrets:\n  engine: { file: /var/run/docker.sock }\n  plain: { file: ./plain.txt }\nconfigs:\n  engine: { file: /run/docker.sock }\n'
    + 'volumes:\n  plain: {}\n  socket:\n    driver_opts: { type: none, o: bind, device: /var/run/docker.sock }\n');
  const config = resolve(file);
  const access = [...lines.keys()].map((index) => hostAccess(config.services[`s${index}`], config));
  assert.deepEqual(access, [...Object.values(forms).map((grant) => [grant]), ...safe.map(() => [])]);
});

test('only a build section with a policy that never pulls exempts an image from pinning', { skip }, (t) => {
  const policies = { never: false, build: false, always: true, missing: true, if_not_present: true, daily: true };
  const service = (name, lines) => `  ${name}:\n    image: example\n${lines.map((line) => `    ${line}\n`).join('')}`;
  const file = path.join(temporaryDirectory(t, 'compose-policy-'), 'compose.yml');
  writeFileSync(file, `name: fixture\nservices:\n${service('default', ['build: .'])}${service('unbuilt', ['pull_policy: never'])}`
    + Object.keys(policies).map((policy) => service(policy, ['build: .', `pull_policy: ${policy}`])).join(''));
  const { services } = resolve(file);
  assert.deepEqual(Object.fromEntries(Object.entries(services).map(([name, value]) => [name, mayPull(value)])),
    { ...policies, default: true, unbuilt: true });
});

test('images mounted as volumes or read as build contexts need a pin too', { skip }, (t) => {
  const file = path.join(temporaryDirectory(t, 'compose-policy-'), 'compose.yml');
  writeFileSync(file, `name: fixture
services:
  built:
    image: example
    pull_policy: never
    build: { context: ., additional_contexts: { base: "docker-image://alpine:3", source: ./src, sibling: "service:default" } }
    volumes: [{ type: image, source: "busybox:latest", target: /assets }, "./data:/data", "named:/named"]
  default: { image: "example:1", build: . }
volumes: { named: {} }
`);
  const { services } = resolve(file);
  assert.deepEqual(pulledImages(services.built), ['busybox:latest', 'alpine:3']);
  assert.deepEqual(pulledImages(services.default), ['example:1']);
});

test('image pins need a version and a digest', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  for (const image of [`grafana/loki:1.2.3@${digest}`, `localhost:5000/loki:1@${digest}`]) assert.ok(isPinned(image), image);
  for (const image of [undefined, 'grafana/loki', 'grafana/loki:1.2.3', `grafana/loki@${digest}`, `localhost:5000/loki@${digest}`,
    `grafana/loki:latest@${digest}`, 'grafana/loki:1.2.3@sha256:abc']) assert.ok(!isPinned(image), String(image));
});

// depends_on does not enable the profile of the service it names, and the benchmark services depend on Alloy.
test('documented commands enable the observability profile together with the services', () => {
  const documents = execFileSync('git', ['ls-files', '-z', '--', '*.md', '*.html'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter((name) => name && existsSync(path.join(root, name)));
  // A command can continue on the next line, with a backslash (Bash) or a backtick (PowerShell).
  const commands = documents.flatMap((name) => readFileSync(path.join(root, name), 'utf8').replaceAll(/[ \t][\\`]\r?\n[ \t]*/g, ' ').split(/\r?\n/)
    .filter((line) => /docker compose .*--profile[= ]SERVICES\b/.test(line)).map((line) => `${name}: ${line.trim()}`));
  assert.ok(commands.length > 0, 'Expected documented commands');
  assert.deepEqual(commands.filter((command) => !/--profile[= ]OBS\b/.test(command)), []);
});
