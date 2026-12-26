import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { SHIPPED_STAGES, collectImages, dockerfileImages } from '../scanners/trivy-images.mjs';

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
const hadolint = parseYaml(read('.hadolint.yaml'));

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
// Given trusted registries, it fails any other lookup before sending a request.
function resolve(dockerfiles, { offline = false, trusted } = {}) {
  const args = offline ? ['-offline'] : [];
  if (trusted) args.push('-trusted-registries', [...trusted].join(','));
  const result = spawnSync(resolver(), args, {
    cwd: repoRoot, encoding: 'utf8', input: JSON.stringify(dockerfiles), timeout: 360_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

// Repository Dockerfiles read base-image configuration from their registries,
// as a build does, but only from the registries .hadolint.yaml trusts; resolve
// them once for every test below.
let repositoryReport;
function repository() {
  if (!repositoryReport) {
    const trusted = hadolint.trustedRegistries;
    // Checked before any lookup: the resolver trusts every registry without the list.
    assert.ok(Array.isArray(trusted) && trusted.length > 0, '.hadolint.yaml must list trustedRegistries');
    const dockerfiles = files.map((file) => ({ path: file, source: read(file) }));
    repositoryReport = resolve(dockerfiles, { trusted });
    assert.deepEqual(repositoryReport.files.map((file) => file.path), files);
  }
  return repositoryReport;
}

// Fixtures give every base image an empty configuration, so they need no registry.
function resolveFixtures(sources, options = {}) {
  return resolve(sources.map((source, index) => ({ path: `fixture-${index}`, source })), { ...options, offline: true }).files;
}

// A rejected fixture must resolve and fail the policy, not fail to resolve;
// fixtures that must not resolve are listed with the error they expect.
function assertUnresolvable(file, expected, source) {
  assert.match(file.error ?? '', expected, source);
}

function assertRejected(file, violations, source) {
  assert.equal(file.error, undefined, `${source}: must resolve, then fail the policy`);
  assert.notDeepEqual(violations, [], source);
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
// A defined but empty value is not undefined, so a stage whose own USER expands
// to nothing is rejected as well; a builder may still omit USER.
function userViolations(file) {
  if (file.error) return [`unresolved: ${file.error}`];
  const violations = file.checkSkips.map((rule) => `# check directive skips ${rule}`);
  violations.push(...file.warnings.filter((warning) => warning.includes(': UndefinedVar: ')));
  for (const stage of file.stages) {
    const label = stage.final ? 'final stage' : `stage ${stage.name}`;
    if (stage.user && !/^\d+(?::\d+)?$/.test(stage.user)) violations.push(`${label}: USER resolves to ${stage.user}`);
    if (!stage.user && stage.setsUser) violations.push(`${label}: USER resolves to an empty user`);
    if (!stage.final) continue;
    if (!stage.user) violations.push('final stage has no USER, and its base image sets none');
    else if (/^0+(?::|$)/.test(stage.user)) violations.push(`final stage runs as root: ${stage.user}`);
  }
  return violations;
}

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

// The Actions runner builds these with its Docker's built-in frontend when a
// job starts; a # syntax line would pull the frontend from Docker Hub in every
// job that uses the action.
const runnerFrontend = ['.github/actions/checkov/Dockerfile', '.github/actions/hadolint/Dockerfile', '.github/actions/semgrep/Dockerfile', '.github/actions/trivy/Dockerfile'];

// The resolver reports the directive where docker build reads it, at the top of
// the file. The -labs image is the same release with experimental flags, which
// the stable resolver rejects as unknown rather than misreading.
function syntaxViolations(file, frontend) {
  if (!file.syntax && runnerFrontend.includes(file.path)) return [];
  const release = /^docker\/dockerfile:(\d+\.\d+\.\d+)(?:-labs)?@sha256:[a-f0-9]{64}$/.exec(file.syntax)?.[1];
  if (release === frontend) return [];
  return [`syntax "${file.syntax}" must pin docker/dockerfile:${frontend} by digest, the release ${resolverModule} resolves with`];
}

test('the resolver runs the Dockerfile frontend release every syntax directive pins', () => {
  const { buildkit, frontend, files: resolved } = repository();
  // The binary reports the BuildKit version it was linked with; go.mod must agree.
  const requirement = `github.com/moby/buildkit ${buildkit}`;
  assert.ok(read(`${resolverModule}/go.mod`).split(/\r?\n/).some((line) => line.trim() === requirement), requirement);
  for (const file of runnerFrontend) assert.ok(files.includes(file), `${file} no longer exists: remove it from runnerFrontend`);
  for (const file of resolved) assert.deepEqual(syntaxViolations(file, frontend), [], file.path);
});

test('every Dockerfile pins the exact frontend release by digest, in a directive docker build reads', () => {
  // A made-up release, so the fixtures do not follow the Renovate-managed pin.
  const pin = `docker/dockerfile:9.8.7@sha256:${'a'.repeat(64)}`;
  const accepted = [
    `# syntax=${pin}\nFROM a\n`, `# escape=\\\n# syntax=${pin}\nFROM a\n`,
    `# syntax=docker/dockerfile:9.8.7-labs@sha256:${'b'.repeat(64)}\nFROM a\n`,
  ];
  const rejected = [
    'FROM a\n',
    // docker build reads directives only before any comment, blank line or instruction.
    `# note\n# syntax=${pin}\nFROM a\n`, `\n# syntax=${pin}\nFROM a\n`, `FROM a\n# syntax=${pin}\n`,
    // The exact release, by digest, of the docker/dockerfile image.
    `# syntax=docker/dockerfile:9.8@sha256:${'a'.repeat(64)}\nFROM a\n`,
    `# syntax=docker/dockerfile:9.8.8@sha256:${'a'.repeat(64)}\nFROM a\n`,
    '# syntax=docker/dockerfile:9.8.7\nFROM a\n',
    `# syntax=example/dockerfile:9.8.7@sha256:${'a'.repeat(64)}\nFROM a\n`,
  ];
  const results = resolveFixtures([...accepted, ...rejected]);
  accepted.forEach((source, index) => assert.deepEqual(syntaxViolations(results[index], '9.8.7'), [], source));
  rejected.forEach((source, index) => assert.notDeepEqual(syntaxViolations(results[accepted.length + index], '9.8.7'), [], source));
  // Only the runner-built Dockerfiles may omit the directive, and a directive there is checked too.
  assert.deepEqual(syntaxViolations({ path: runnerFrontend[0], syntax: '' }, '9.8.7'), []);
  assert.notDeepEqual(syntaxViolations({ path: runnerFrontend[0], syntax: 'docker/dockerfile:9.8.7' }, '9.8.7'), []);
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
  const resolved = repository().files;
  for (const file of resolved) assert.deepEqual(imageViolations(file, trusted), [], file.path);
  // A Dockerfile built only from scratch pulls nothing, but the repository as a
  // whole must, or lookups went unrecorded.
  assert.ok(resolved.some((file) => file.images.length > 0), 'no repository Dockerfile resolves an image');
});

test('every stage ends as a numeric user and the final stage is not root', () => {
  for (const file of repository().files) assert.deepEqual(userViolations(file), [], file.path);
});

// Trivy's image list comes from a line-based reader; BuildKit's own base for the
// final stage and each shipped stage is the reference. Comparing with every image
// a Dockerfile pulls would accept a build stage's base for the final one.
function trivyViolations(file, source) {
  const qualified = (image) => {
    const segments = image.split('/');
    if (segments.length === 1) return `docker.io/library/${image}`;
    return /[.:]/.test(segments[0]) ? image : `docker.io/${image}`;
  };
  const shipped = SHIPPED_STAGES.filter((entry) => entry.file === file.path)
    .map(({ stage }) => file.stages.find(({ name }) => name === stage));
  const expected = [file.stages.at(-1), ...shipped].map((stage) => stage?.base).filter((base) => base !== '');
  const actual = dockerfileImages(source, file.path).map(({ image }) => qualified(image));
  return isDeepStrictEqual(actual, expected) ? [] : [`Trivy would scan ${actual}, but the image is built from ${expected}`];
}

test('Trivy scans exactly the images BuildKit builds the final images from', () => {
  const resolved = repository().files.filter((file) => /^(?:services|utils)\//.test(file.path));
  assert.ok(resolved.length > 0);
  for (const file of resolved) assert.deepEqual(trivyViolations(file, read(file.path)), [], file.path);
  // The helper finds the same Dockerfiles by walking the tree.
  const scanned = new Set(collectImages(repoRoot).map(({ image }) => image));
  for (const file of resolved) {
    for (const { image } of dockerfileImages(read(file.path), file.path)) assert.ok(scanned.has(image), `${file.path}: ${image} is not scanned`);
  }
});

test('the Trivy comparison accepts supported Dockerfiles and rejects misread ones', () => {
  const accepted = [
    'ARG BASE=alpine:1\nARG OTHER=1 BASE=busybox:2\nFROM alpine:1 AS build\nFROM ${BASE}\nUSER 1\n',
    'ARG TAG="3" NAME=app\nARG BASE=$NAME:${TAG}\nFROM grafana/tool:1 AS build\nARG BASE=ignored:1\nFROM gcr.io/x/${BASE} AS last\n',
    'FROM alpine:1 AS One\nFROM one AS two\nCOPY --from=busybox:2 /x /x\nFROM two\n', 'FROM alpine:1 AS build\nFROM scratch\nCOPY --from=build /x /x\n',
  ];
  // Forms the line-based reader does not support must fail here, not scan the wrong image.
  const rejected = [
    'ARG BASE=alpine:1\nARG OTHER=1 \\\n  BASE=busybox:2\nFROM alpine:1 AS build\nFROM ${BASE}\n',
    'FROM alpine:1 AS build\nFROM busybox:2\nRUN echo \\\n  FROM alpine:1\n',
    'FROM alpine:1 AS build\nFROM busybox:2\nRUN <<EOF\nFROM alpine:1\nEOF\n',
  ];
  const sources = [...accepted, ...rejected];
  const results = resolveFixtures(sources);
  sources.forEach((source, index) => {
    assert.equal(results[index].error, undefined, source);
    assert.equal(trivyViolations(results[index], source).length, index < accepted.length ? 0 : 1, source);
  });
});

test('image validation rejects latest, missing, unresolved and malformed versions', () => {
  // Offline base images have no layers, which the frontend treats as scratch and
  // does not pull: every image below is found because the resolver records each
  // reference the frontend looks up.
  const unresolvable = [
    ['FROM ${MISSING}', /base name \(\$\{MISSING\}\) should not be blank/],
    ['ARG BASE=${BASE}\nFROM ${BASE}', /base name \(\$\{BASE\}\) should not be blank/],
    ['FROM example:1@sha256:bad', /invalid reference format/],
  ];
  const rejected = [
    'FROM example', 'FROM example:latest', 'FROM registry:5000/example',
    'ARG BASE=example:latest\nFROM ${BASE}',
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
  const results = resolveFixtures([...rejected, ...accepted, ...unresolvable.map(([source]) => source)]);
  rejected.forEach((source, index) => assertRejected(results[index], imageViolations(results[index]), source));
  accepted.forEach((source, index) => assert.deepEqual(imageViolations(results[rejected.length + index]), [], source));
  const offset = rejected.length + accepted.length;
  unresolvable.forEach(([source, expected], index) => assertUnresolvable(results[offset + index], expected, source));
  // Stage references and scratch are not images; the frontend normalizes the rest.
  assert.deepEqual(results[offset - 2].images, ['docker.io/library/alpine:3.21']);
  assert.deepEqual(results[offset - 1].images, []);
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
  // The policy rejects what the frontend resolved; given the allowlist, the
  // resolver refuses the same references before any request.
  const results = resolveFixtures(sources);
  const enforced = resolveFixtures(sources, { trusted });
  sources.forEach((source, index) => {
    const violations = imageViolations(results[index], trusted);
    if (index < 6) {
      assert.deepEqual(violations, [], source);
      assert.equal(enforced[index].error, undefined, source);
    } else {
      assertRejected(results[index], violations, source);
      assert.ok(violations.every((violation) => violation.endsWith('is not from a trustedRegistries entry in .hadolint.yaml')), source);
      assertUnresolvable(enforced[index], /registry \S+ is not trusted, so it was not contacted/, source);
    }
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
    // A # check comment above an instruction is parsed, not fatal.
    'FROM a\n# check=error=true\nUSER 1\n',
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
    // A builder stage may not end as a named user, name an undefined variable or expand to nothing.
    'FROM a AS build\nUSER app\nFROM b\nUSER 1\n',
    'FROM a AS build\nUSER ${MISSING}\nFROM b\nUSER 1\n',
    'FROM a AS build\nARG U=\nUSER $U\nFROM b\nUSER 1\n',
    'ARG U=""\nFROM a AS build\nARG U\nUSER ${U}\nFROM b\nUSER 1\n',
    // A # check directive or a # check comment above an instruction cannot hide an undefined variable.
    '# check=skip=UndefinedVar\nFROM a AS build\nUSER ${MISSING}\nFROM b\nUSER 1\n',
    '# check=skip=all\nFROM a\nUSER 1\n',
    'FROM a AS build\n# check=skip=UndefinedVar\nUSER ${MISSING}\nFROM b\nUSER 1\n',
    // Stages resolve with the final build's TARGETSTAGE, here runtime.
    'FROM a AS stage1000\nARG TARGETSTAGE\nUSER ${TARGETSTAGE#stage}\nFROM b AS runtime\nUSER 1\n',
    // An unused stage runs its base's ONBUILD triggers only when resolved itself.
    'FROM a AS base\nONBUILD USER $MISSING\nFROM base AS unused\nFROM b\nUSER 1\n',
  ];
  const unresolvable = [
    // A stage without a name cannot be resolved on its own.
    ['FROM a\nUSER 1\nFROM b\nCOPY --from=0 /x /x\nUSER 1\n', /stage 0 has no name/],
    // A build argument restoring the final TARGETSTAGE would override these.
    ['ARG TARGETSTAGE=x\nFROM a AS build\nFROM b\nUSER 1\n', /ARG TARGETSTAGE default/],
    ['FROM a AS build\nARG TARGETSTAGE=x\nUSER 1\nFROM b\nUSER 1\n', /ARG TARGETSTAGE default/],
    ['FROM a AS base\nONBUILD ARG TARGETSTAGE=x\nFROM base AS child\nFROM b\nUSER 1\n', /ONBUILD trigger naming TARGETSTAGE/],
  ];
  const results = resolveFixtures([...accepted, ...rejected, ...unresolvable.map(([source]) => source)]);
  accepted.forEach((source, index) => assert.deepEqual(userViolations(results[index]), [], source));
  rejected.forEach((source, index) => {
    const file = results[accepted.length + index];
    assertRejected(file, userViolations(file), source);
  });
  const offset = accepted.length + rejected.length;
  unresolvable.forEach(([source, expected], index) => assertUnresolvable(results[offset + index], expected, source));
});
