import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

// The inventory Hadolint lints in CI: the workflow's own git pathspec. Untracked
// files that are not ignored are added, so a new Dockerfile is checked locally
// before it is committed.
function hadolintPathspecs() {
  const pathspec = /git ls-files -z -- ((?:'[^'\n]+' ?)+)/.exec(read('.github/workflows/hadolint.yml'))?.[1];
  assert.ok(pathspec, 'Hadolint workflow pathspec');
  return [...pathspec.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function gitFiles(...options) {
  const result = spawnSync('git', ['ls-files', '-z', ...options, '--', ...hadolintPathspecs()], {
    cwd: repoRoot, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\0').filter(Boolean);
}

const tracked = gitFiles();
const files = [...new Set([...tracked, ...gitFiles('--others', '--exclude-standard')])]
  .filter((file) => existsSync(new URL(`../../${file}`, import.meta.url)));

// BuildKit's own Dockerfile frontend resolves each file: build arguments, ENV,
// stage inheritance and base-image configuration come out exactly as a build
// would see them, without running any build step. The resolver lives in its own
// Go module so its BuildKit version is pinned and reviewed like any dependency.
const resolverModule = '.github/dockerfile-resolver';
const scratch = mkdtempSync(path.join(tmpdir(), 'dockerfile-policy-'));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

let resolverBinary;
function resolver() {
  if (resolverBinary) return resolverBinary;
  const binary = path.join(scratch, process.platform === 'win32' ? 'dockerfile-resolver.exe' : 'dockerfile-resolver');
  const build = spawnSync('go', ['-C', resolverModule, 'build', '-mod=readonly', '-trimpath', '-o', binary, '.'], {
    cwd: repoRoot, encoding: 'utf8', timeout: 600_000,
  });
  assert.equal(build.status, 0, `Building ${resolverModule} needs the Go version in its go.mod: ${build.error?.message ?? build.stderr}`);
  resolverBinary = binary;
  return binary;
}

// The resolver reads the Dockerfiles as JSON on standard input and opens no paths.
function resolve(dockerfiles, { offline = false } = {}) {
  const result = spawnSync(resolver(), offline ? ['-offline'] : [], {
    cwd: repoRoot, encoding: 'utf8', input: JSON.stringify(dockerfiles), timeout: 360_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

// Repository Dockerfiles read base-image configuration from their registries,
// as a build does; resolve them once for every test below.
let repositoryReport;
function repository() {
  if (!repositoryReport) {
    repositoryReport = resolve(files.map((file) => ({ path: file, source: read(file) })));
    assert.deepEqual(repositoryReport.files.map((file) => file.path), files);
  }
  return repositoryReport;
}

// Fixtures give every base image an empty configuration, so they need no registry.
function resolveFixtures(sources) {
  return resolve(sources.map((source, index) => ({ path: `fixture-${index}`, source })), { offline: true }).files;
}

// A normalized reference such as docker.io/library/alpine:3.25@sha256:...: the
// frontend has already added the registry, the library namespace and the
// implicit latest tag, and an online resolution adds the digest it pulled.
function parseImage(image) {
  const [name, digest] = image.split('@');
  const components = name.split('/');
  const last = components.at(-1);
  return {
    registry: components.length > 1 ? components[0] : undefined,
    tag: last.includes(':') ? last.split(':').at(-1) : undefined,
    digest,
  };
}

function imageViolations(file, trustedRegistries) {
  if (file.error) return [`unresolved: ${file.error}`];
  const violations = [];
  for (const image of file.images) {
    const { registry, tag, digest } = parseImage(image);
    if (tag === 'latest') violations.push(`mutable latest image: ${image}`);
    if (!tag && !digest) violations.push(`missing image version: ${image}`);
    if (trustedRegistries && !trustedRegistries.has(registry)) {
      violations.push(`${image} is not from a trustedRegistries entry in .hadolint.yaml`);
    }
  }
  return violations;
}

// Require numeric UID[:GID] users so a runtime can verify that a container is
// not root. Each stage is checked as it ends; the final stage must have a user,
// set in the Dockerfile or inherited from its base image, and not UID 0. A USER
// naming an undefined variable resolves to an empty string, so the frontend's
// UndefinedVar warning counts too, and a # check directive may not skip checks.
function userViolations(file) {
  if (file.error) return [`unresolved: ${file.error}`];
  const violations = file.checkSkips.map((rule) => `# check directive skips ${rule}`);
  violations.push(...file.warnings.filter((warning) => warning.includes(': UndefinedVar: ')));
  for (const stage of file.stages) {
    const label = stage.final ? 'final stage' : `stage ${stage.name}`;
    if (stage.user && !/^\d+(?::\d+)?$/.test(stage.user)) violations.push(`${label}: USER resolves to ${stage.user}`);
    if (!stage.final) continue;
    if (!stage.user) violations.push('final stage has no USER, and its base image sets none');
    else if (/^0+(?::|$)/.test(stage.user)) violations.push(`final stage runs as root: ${stage.user}`);
  }
  return violations;
}

const hadolint = parseYaml(read('.hadolint.yaml'));

// Inline pragmas must stay scoped and explained: a comment line directly above
// gives the reason, the next line is the instruction it covers, and no pragma
// repeats a central exclusion or widens to the whole file. Hadolint honours
// indented pragmas and instructions in any case, so both are accepted. Other
// spellings are rejected: Hadolint ignores some (`# Hadolint`), and the rest
// keep one canonical form.
function pragmaViolations(source, centralIgnores) {
  const lines = source.split(/\r?\n/);
  const violations = [];
  lines.forEach((line, index) => {
    if (!/^\s*#\s*hadolint\b/i.test(line)) return;
    const pragma = /^\s*# hadolint ignore=((?:DL|SC)\d{4}(?:,(?:DL|SC)\d{4})*)$/.exec(line);
    if (!pragma) {
      violations.push(`${index + 1}: unsupported pragma form`);
      return;
    }
    const reason = lines[index - 1] ?? '';
    if (!/^\s*#\s*\S/.test(reason) || /^\s*#\s*hadolint\b/i.test(reason)) violations.push(`${index + 1}: no reason above`);
    if (!/^\s*[a-z]+\s/i.test(lines[index + 1] ?? '')) violations.push(`${index + 1}: no instruction below`);
    for (const rule of pragma[1].split(',')) {
      if (centralIgnores.includes(rule)) violations.push(`${index + 1}: ${rule} is already excluded centrally`);
    }
  });
  return violations;
}

test('the policy covers every Dockerfile Hadolint lints, and Workflow Quality runs it', () => {
  assert.ok(read('.github/workflows/workflow_quality.yml').includes('scripts/ci/dockerfile-policy.test.mjs'));
  assert.ok(files.length > 0);
  for (const file of ['.github/actions/hadolint/Dockerfile', 'utils/wrk2/Dockerfile']) assert.ok(files.includes(file), file);
  for (const file of tracked) assert.ok(files.includes(file), `${file}: every Dockerfile Hadolint lints is checked here`);
});

test('the resolver runs the Dockerfile frontend release every syntax directive pins', () => {
  const { buildkit, frontend } = repository();
  // The binary reports the BuildKit version it was linked with; go.mod must agree.
  const requirement = `github.com/moby/buildkit ${buildkit}`;
  assert.ok(read(`${resolverModule}/go.mod`).split(/\r?\n/).some((line) => line.trim() === requirement), requirement);
  for (const file of files) {
    const syntax = /^#\s*syntax\s*=\s*(\S+)/im.exec(read(file))?.[1];
    if (!syntax) continue;
    const release = /^docker\/dockerfile:(\d+\.\d+)(?:-labs)?@sha256:[a-f0-9]{64}$/.exec(syntax)?.[1];
    assert.equal(release, frontend, `${file}: syntax ${syntax} must pin docker/dockerfile:${frontend}, the release ${resolverModule} resolves with`);
  }
});

test('every Dockerfile resolves with no BuildKit check warnings', () => {
  for (const file of repository().files) {
    assert.equal(file.error, undefined, `${file.path}: ${file.error}`);
    assert.deepEqual(file.checkSkips, [], `${file.path}: a # check directive may not skip checks`);
    assert.deepEqual(file.warnings, [], file.path);
    assert.ok(file.stages.at(-1)?.final, file.path);
  }
});

test('every image a build pulls is versioned and comes from a trusted registry', () => {
  // Hadolint's DL3007 and DL3026 skip images held in build arguments, and
  // neither sees COPY --from or RUN --mount images resolved from them.
  assert.ok(hadolint.trustedRegistries.length > 0);
  const trusted = new Set(hadolint.trustedRegistries);
  for (const file of repository().files) {
    assert.ok(file.images.length > 0, `${file.path}: resolves no image`);
    assert.deepEqual(imageViolations(file, trusted), [], file.path);
  }
});

test('every stage ends as a numeric user and the final stage is not root', () => {
  for (const file of repository().files) assert.deepEqual(userViolations(file), [], file.path);
});

test('image validation rejects latest, missing, unresolved and malformed versions', () => {
  // Offline base images have no layers, which the frontend treats as scratch and
  // does not pull: every image below is found because the resolver records each
  // reference the frontend looks up.
  const rejected = [
    'FROM example', 'FROM example:latest', 'FROM registry:5000/example',
    'ARG BASE=example:latest\nFROM ${BASE}', 'FROM ${MISSING}',
    'ARG BASE=${BASE}\nFROM ${BASE}', 'FROM example:1@sha256:bad',
    // Defaults are captured in order, on continuation lines and in multi-value ARGs.
    'ARG TAG=latest\nARG BASE=alpine:${TAG}\nARG TAG=3.21\nFROM ${BASE}',
    'ARG TAG=3.21\nARG X=1 \\\n  TAG=latest\nFROM alpine:${TAG}',
    'ARG TAG=3.21 \\\n  # comment\n  BASE=alpine:latest\nFROM ${BASE}',
    'ARG TAG=3.25\nARG TAG=latest BASE=alpine:${TAG}\nFROM ${BASE}',
    // Every stage counts, indented or not, and so do images outside FROM.
    'FROM alpine:3.21 AS build\n FROM alpine:latest',
    'FROM alpine:3.21 AS build\n\tFROM alpine:latest',
    'FROM alpine:latest AS unused\nFROM alpine:3.21',
    'FROM alpine:3.21\nCOPY --from=busybox /bin/sh /sh',
    'FROM alpine:3.21\nRUN --mount=from=busybox:latest,target=/x true',
  ];
  const accepted = [
    'ARG BASE=registry:5000/example:1.2\nFROM ${BASE} AS builder\nFROM builder AS runner',
    `FROM example@sha256:${'a'.repeat(64)}`,
    'ARG TAG=3.21\nARG BASE=alpine:${TAG}\nARG TAG=latest\nFROM ${BASE}',
    'ARG TAG=3.21\nARG TAG=${TAG}.1\nFROM alpine:${TAG}',
    'ARG TAG=3.21 BASE=alpine:3.20\nFROM ${BASE}',
    ' arg TAG=3.21\n\tARG BASE=alpine:${TAG}\n from ${BASE} AS build\n FROM build',
    'ARG STAGE=build\nFROM alpine:3.21 AS build\nFROM ${STAGE}',
    'FROM scratch',
  ];
  const results = resolveFixtures([...rejected, ...accepted]);
  rejected.forEach((source, index) => assert.notDeepEqual(imageViolations(results[index]), [], source));
  accepted.forEach((source, index) => assert.deepEqual(imageViolations(results[rejected.length + index]), [], source));
  // Stage references and scratch are not images; the frontend normalizes the rest.
  assert.deepEqual(results.at(-2).images, ['docker.io/library/alpine:3.21']);
  assert.deepEqual(results.at(-1).images, []);
  assert.deepEqual(results[rejected.length].images, ['registry:5000/example:1.2']);
});

test('registries are trusted by the normalized reference the frontend pulls', () => {
  const trusted = new Set(['docker.io', 'gcr.io', 'quay.io:443']);
  const sources = [
    'FROM alpine:3.25', 'FROM library/alpine:3.25', 'FROM hadolint/hadolint:v2', 'FROM docker.io/library/alpine:3.25',
    'FROM gcr.io/distroless/static:nonroot', 'FROM quay.io:443/example:1',
    'FROM registry:5000/example:1.2', 'FROM localhost/example:1', `FROM quay.io/example/app@sha256:${'a'.repeat(64)}`,
    'ARG BASE=quay.io/example:1\nFROM ${BASE} AS build\nFROM build',
    'ARG BASE=untrusted.example/meta:1\nFROM ${BASE} AS build\nFROM alpine:3.25',
  ];
  const results = resolveFixtures(sources);
  sources.forEach((source, index) => {
    const violations = imageViolations(results[index], trusted);
    if (index < 6) assert.deepEqual(violations, [], source);
    else assert.notDeepEqual(violations, [], source);
  });
});

test('only the approved healthcheck and literal image-tag rules are excluded centrally', () => {
  const config = read('.github/checkov.yml').replace(/^ *#.*\r?\n/gm, '');
  const exclusions = /^skip-check:\r?\n((?: +-[^\r\n]+\r?\n)+)/m.exec(config)?.[1];
  assert.ok(exclusions, 'Central Checkov exclusions must be explicit');
  assert.deepEqual([...exclusions.matchAll(/- (\S+)/g)].map((match) => match[1]), ['CKV_DOCKER_2', 'CKV_DOCKER_7']);
  for (const file of files) assert.doesNotMatch(read(file), /checkov:skip=CKV_DOCKER_[27]\b/, file);
});

test('Hadolint fails on every finding with no central exclusions', () => {
  assert.ok(read('.github/workflows/hadolint.yml').includes('config: .hadolint.yaml'));
  // Any new key (an override, no-fail or a lower threshold) is a policy change: review it here.
  assert.deepEqual(Object.keys(hadolint).sort((a, b) => a.localeCompare(b)), ['failure-threshold', 'ignored', 'trustedRegistries']);
  assert.equal(hadolint['failure-threshold'], 'style');
  // Exceptions are inline pragmas with a reason, scoped to one instruction.
  assert.deepEqual(hadolint.ignored, []);
  assert.ok(hadolint.trustedRegistries.every((registry) => typeof registry === 'string' && registry === registry.toLowerCase()));
});

test('inline Hadolint pragmas are explained, scoped to one instruction and not central', () => {
  for (const file of files) assert.deepEqual(pragmaViolations(read(file), hadolint.ignored), [], file);
  const ok = '# Reason.\n# hadolint ignore=SC2086\nRUN echo $A\n';
  assert.deepEqual(pragmaViolations(ok, ['DL3018']), []);
  assert.deepEqual(pragmaViolations('# Reason.\n# hadolint ignore=SC2086,DL3003\nRUN cd x\n', []), []);
  for (const accepted of [
    '# Reason.\n# hadolint ignore=SC2086\nrun echo $A\n',
    '  # Reason.\n  # hadolint ignore=SC2086\n  RUN echo $A\n',
    '\t# Reason.\n\t# hadolint ignore=SC2086\n\trun echo $A\n',
    '# Reason.\r\n# hadolint ignore=SC2086\r\nRUN echo $A\r\n',
  ]) assert.deepEqual(pragmaViolations(accepted, ['DL3018']), [], accepted);
  for (const source of [
    'FROM a\n# hadolint ignore=SC2086\nRUN echo $A\n',
    '\n# hadolint ignore=SC2086\nRUN echo $A\n',
    '# hadolint ignore=SC2046\n# hadolint ignore=SC2086\nRUN echo $A\n',
    '# Reason.\n# hadolint ignore=SC2086\n\nRUN echo $A\n',
    '  # Reason.\n  # hadolint ignore=SC2086\n  \n  RUN echo $A\n',
    '  # Reason.\n  # hadolint ignore=SC2086\n  # Another comment.\n  run echo $A\n',
    '  \n  # hadolint ignore=SC2086\n  RUN echo $A\n',
    '# Reason.\n# hadolint ignore=SC2086\n# Another comment.\nRUN echo $A\n',
    '# Reason.\n# hadolint ignore=DL3018\nRUN apk add curl\n',
    '# Reason.\n# hadolint ignore=SC2086,DL3018\nRUN apk add $A\n',
    '# Reason.\n# hadolint global ignore=SC2086\nRUN echo $A\n',
    '# Reason.\n# hadolint shell=sh\nRUN echo $A\n',
    '# Reason.\n#hadolint ignore=SC2086\nRUN echo $A\n',
    '# Reason.\n# hadolint ignore=SC2086 \nRUN echo $A\n',
    '# Reason.\n# Hadolint ignore=sc2086\nRUN echo $A\n',
  ]) assert.notDeepEqual(pragmaViolations(source, ['DL3018']), [], source);
});

test('USER validation follows the frontend through build arguments, ENV and stages', () => {
  const accepted = [
    'FROM a\nUSER 65532:65532\n',
    'FROM a\nuser 1000\n',
    'ARG U=10\nFROM a AS build\nUSER 0\nFROM b\nARG U\nARG G=20\nUSER ${U}:$G\n',
    'FROM a\r\n  ARG U="65532"\r\n  USER ${U}:${U}\r\n',
    'FROM a\nARG U=app\nENV U=65532\nUSER ${U}:65532\n',
    'FROM a\nARG U=65532\nENV RUNTIME_USER=${U} OTHER=x\nUSER ${RUNTIME_USER}\n',
    'FROM a AS base\nENV U 1000\nFROM base\nUSER $U\n',
    'FROM a\nARG U=10 G=20\nUSER ${U}:${G}\n',
    'FROM a\nENV U=1 \\\n  # note\n  G=2\nUSER ${U}:${G}\n',
    'FROM a\nUSER \\\n  65532\n',
    'FROM a\nENV U=0\nENV U=65532 OTHER=$U\nUSER $U\n',
    'FROM a\nARG U=0\nARG U=65532 V=$U\nUSER $V\n',
    'FROM a AS base\nARG U=65532\nFROM base\nUSER $U\n',
    'ARG BASE=base\nFROM a AS base\nENV U=65532\nFROM ${BASE}\nUSER $U\n',
    'ARG BASE=base\nFROM a AS base\nARG U=65532\nFROM $BASE AS final\nUSER ${U}:${U}\n',
    // A stage built from another inherits its user.
    'FROM a AS base\nUSER 65532\nFROM base\n',
    // An ARG declared after an inherited ENV of the same name wins; checked with
    // a real dockerfile:1.29 build, which the hand-written parser got wrong.
    'FROM a AS base\nENV U=app\nFROM base\nARG U=10\nUSER ${U}\n',
    // The frontend honours a changed escape character.
    '# escape=`\nFROM a\nENV U=1 `\n  G=2\nUSER ${U}:${G}\n',
  ];
  const rejected = [
    'FROM a\nUSER nonroot\n', 'FROM a\nUSER 10:nonroot\n', 'FROM a\nARG U=nonroot\nUSER ${U}\n',
    'ARG U=10\nFROM a\nUSER ${U}\n', 'FROM a\nUSER ${MISSING}\n', 'FROM a\nUSER 0:0\n', 'FROM a\nUSER 0\n',
    'FROM a AS first\nUSER 10\nFROM b\n', 'FROM a AS first\nARG U=10\nFROM b\nUSER ${U}\n',
    'FROM a\nARG U=65532\nENV U=app\nUSER ${U}:65532\n', 'FROM a AS base\nARG U=10\nFROM base\nENV U=app\nUSER ${U}\n',
    'FROM a AS base\nENV U=10\nFROM other\nUSER ${U}\n',
    'FROM a\nARG U=65532\nENV OTHER=x \\\n    U=0\nUSER $U\n',
    'FROM a\nARG U=0\nENV U=65532 RUN_AS=$U\nUSER $RUN_AS\n',
    'FROM a\nUSER \\\n  0\n', 'FROM a\nARG U=10 \\\n  U=app\nUSER ${U}\n',
    'FROM a\nARG U=65532\nARG U=0 V=$U\nUSER $V\n', 'ARG U=65532\nARG U=0 V=$U\nFROM a\nARG V\nUSER $V\n',
    'FROM a AS base\nARG U=65532\nFROM other\nUSER $U\n', 'FROM a AS base\nARG U=app\nFROM base\nUSER $U\n',
    'ARG BASE=base\nFROM a AS base\nARG U=10\nFROM ${BASE}\nENV U=app\nUSER $U\n',
    // A builder stage may not end as a named user, or name an undefined variable.
    'FROM a AS build\nUSER app\nFROM b\nUSER 1\n',
    'FROM a AS build\nUSER ${MISSING}\nFROM b\nUSER 1\n',
    // A # check directive cannot hide an undefined variable.
    '# check=skip=UndefinedVar\nFROM a AS build\nUSER ${MISSING}\nFROM b\nUSER 1\n',
    '# check=skip=all\nFROM a\nUSER 1\n',
    // A stage without a name cannot be resolved on its own.
    'FROM a\nUSER 1\nFROM b\nCOPY --from=0 /x /x\nUSER 1\n',
  ];
  const results = resolveFixtures([...accepted, ...rejected]);
  accepted.forEach((source, index) => assert.deepEqual(userViolations(results[index]), [], source));
  rejected.forEach((source, index) => assert.notDeepEqual(userViolations(results[accepted.length + index]), [], source));
});
