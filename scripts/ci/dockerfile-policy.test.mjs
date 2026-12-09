import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const generatedDirectories = new Set(['node_modules', 'vendor', 'target', 'build', 'dist', '.next', '.venv', 'venv', '_site', 'apm_modules']);

function* dockerfiles(directory) {
  for (const entry of readdirSync(new URL(`../../${directory}`, import.meta.url), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory() && !generatedDirectories.has(entry.name)) yield* dockerfiles(file);
    else if (entry.isFile() && /^(?:Dockerfile(?:\..+)?|.+\.Dockerfile)$/.test(entry.name)) yield file;
  }
}

const files = ['services', 'utils', '.github/actions'].flatMap((directory) => [...dockerfiles(directory)]);

function resolveImage(image, defaults) {
  for (let depth = 0; depth < 8 && image.includes('$'); depth += 1) {
    image = image.replace(/\$\{([A-Z0-9_]+)}|\$([A-Z0-9_]+)/g, (_, braced, plain) => {
      const key = braced ?? plain;
      assert.ok(defaults.has(key), `Missing image argument: ${key}`);
      return defaults.get(key);
    });
  }
  assert.ok(!image.includes('$'), `Unresolved image: ${image}`);
  return image;
}

function assertVersionedImage(image) {
  const [name, digest] = image.split('@');
  const lastComponent = name.split('/').at(-1);
  const tag = lastComponent.includes(':') ? lastComponent.split(':').at(-1) : undefined;
  assert.notEqual(tag, 'latest', `Mutable latest image: ${image}`);
  assert.ok(tag || digest, `Missing image version: ${image}`);
  if (digest) assert.match(digest, /^sha256:[a-f0-9]{64}$/, image);
}

// Returns the resolved external images, without stage references or scratch.
function assertVersionedDefaults(source) {
  const defaults = new Map();
  const stages = new Set();
  const images = [];
  let global = true;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trimStart();
    const arg = /^ARG\s+([A-Z0-9_]+)=(\S+)/i.exec(line);
    // Docker expands each default against the arguments declared before it.
    if (global && arg) defaults.set(arg[1], resolveImage(arg[2].replace(/^["']|["']$/g, ''), defaults));
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (!from) continue;
    global = false;
    const image = resolveImage(from[1], defaults);
    if (image !== 'scratch' && !stages.has(image.toLowerCase())) {
      assertVersionedImage(image);
      images.push(image);
    }
    if (from[2]) stages.add(from[2].toLowerCase());
  }
  assert.equal(global, false, 'Dockerfile must have a FROM instruction');
  return images;
}

// Docker's reference rules: a first path component with a dot or port, or
// "localhost", names a registry; anything else is on Docker Hub.
function registryOf(image) {
  const [first, ...rest] = image.split('@')[0].split('/');
  return rest.length > 0 && (/[.:]/.test(first) || first === 'localhost') ? first : 'docker.io';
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

// Hadolint's DL3066 cannot see a USER held in a variable. Resolve each USER the
// way Docker does: ENV wins over ARG, a stage ARG without a default inherits the
// global one, and a stage built FROM an earlier stage inherits its ENV. Require
// a numeric UID[:GID] so a runtime can verify that it is not root; the final
// stage must set one, and not UID 0.
const unquote = (value) => value.replace(/^"(.*)"$|^'(.*)'$/, (_, double, single) => double ?? single);

function expand(value, stage) {
  return value.replace(/\$\{([A-Za-z0-9_]+)}|\$([A-Za-z0-9_]+)/g, (_, braced, plain) => {
    const key = braced ?? plain;
    return stage.env.get(key) ?? stage.args.get(key) ?? '<unset>';
  });
}

function envPairs(rest) {
  const pairs = [...rest.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g)].map((match) => [match[1], match[2]]);
  if (pairs.length > 0) return pairs;
  const legacy = /^([A-Za-z_][A-Za-z0-9_]*)\s+(.*)$/.exec(rest);
  return legacy ? [[legacy[1], legacy[2]]] : [];
}

function userViolations(source) {
  const globals = new Map();
  const stageEnvs = new Map();
  let stage;
  let finalUser;
  const violations = [];
  source.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (from) {
      stage = { args: new Map(), env: new Map(stageEnvs.get(from[1].toLowerCase()) ?? []) };
      if (from[2]) stageEnvs.set(from[2].toLowerCase(), stage.env);
      finalUser = undefined;
      return;
    }
    const arg = /^ARG\s+([A-Za-z0-9_]+)(?:=(\S+))?/i.exec(line);
    if (arg) {
      const value = arg[2] === undefined ? undefined : unquote(arg[2]);
      if (stage) stage.args.set(arg[1], value === undefined ? globals.get(arg[1]) : expand(value, stage));
      else globals.set(arg[1], value);
      return;
    }
    const env = /^ENV\s+(.+)$/i.exec(line);
    if (env && stage) {
      for (const [key, value] of envPairs(env[1])) stage.env.set(key, expand(unquote(value), stage));
      return;
    }
    const user = /^USER\s+(\S+)/i.exec(line);
    if (!user || !stage) return;
    const resolved = expand(user[1], stage);
    if (!/^\d+(?::\d+)?$/.test(resolved)) violations.push(`${index + 1}: USER ${user[1]} resolves to ${resolved}`);
    finalUser = resolved;
  });
  if (finalUser === undefined) violations.push('final stage sets no USER');
  else if (/^0+(?::|$)/.test(finalUser)) violations.push(`final stage runs as root: ${finalUser}`);
  return violations;
}

test('all Dockerfile image defaults remain versioned with image arguments resolved', () => {
  assert.ok(read('.github/workflows/workflow_quality.yml').includes('scripts/ci/dockerfile-policy.test.mjs'));
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.doesNotThrow(() => assertVersionedDefaults(read(file)), file);
  }
});

test('image-default validation rejects missing, latest, unresolved and malformed pins', () => {
  for (const source of [
    'FROM example', 'FROM example:latest', 'FROM registry:5000/example',
    'ARG BASE=example:latest\nFROM ${BASE}', 'FROM ${MISSING}',
    'ARG BASE=${BASE}\nFROM ${BASE}', 'FROM example:1@sha256:bad',
  ]) assert.throws(() => assertVersionedDefaults(source), source);
  assertVersionedDefaults('ARG BASE=registry:5000/example:1.2\nFROM ${BASE} AS builder\nFROM builder AS runner');
  assertVersionedDefaults(`FROM example@sha256:${'a'.repeat(64)}`);
});

test('only the approved healthcheck and literal image-tag rules are excluded centrally', () => {
  const config = read('.github/checkov.yml').replace(/^ *#.*\r?\n/gm, '');
  const exclusions = /^skip-check:\r?\n((?: +-[^\r\n]+\r?\n)+)/m.exec(config)?.[1];
  assert.ok(exclusions, 'Central Checkov exclusions must be explicit');
  assert.deepEqual([...exclusions.matchAll(/- (\S+)/g)].map((match) => match[1]), ['CKV_DOCKER_2', 'CKV_DOCKER_7']);
  for (const file of files) assert.doesNotMatch(read(file), /checkov:skip=CKV_DOCKER_[27]\b/, file);
});

test('image arguments capture defaults at declaration before later reassignments', () => {
  assert.throws(() => assertVersionedDefaults(
    'ARG TAG=latest\nARG BASE=alpine:${TAG}\nARG TAG=3.21\nFROM ${BASE}',
  ), /Mutable latest image: alpine:latest/);
  assertVersionedDefaults('ARG TAG=3.21\nARG BASE=alpine:${TAG}\nARG TAG=latest\nFROM ${BASE}');
  assertVersionedDefaults('ARG TAG=3.21\nARG TAG=${TAG}.1\nFROM alpine:${TAG}');
});

test('indented instructions validate every stage and resolve versioned arguments', () => {
  for (const indent of [' ', '\t']) {
    assert.throws(() => assertVersionedDefaults(
      `FROM alpine:3.21 AS build\n${indent}FROM alpine:latest`,
    ), /Mutable latest image: alpine:latest/);
    assertVersionedDefaults(`${indent}arg TAG=3.21\n${indent}ARG BASE=alpine:\${TAG}\n${indent}from \${BASE} AS build\n${indent}FROM build`);
  }
});

test('Hadolint fails on every finding with no central exclusions', () => {
  assert.ok(read('.github/workflows/hadolint.yml').includes('config: .hadolint.yaml'));
  // Any new key (an override, no-fail or a lower threshold) is a policy change: review it here.
  assert.deepEqual(Object.keys(hadolint).sort((a, b) => a.localeCompare(b)), ['failure-threshold', 'ignored', 'trustedRegistries']);
  assert.equal(hadolint['failure-threshold'], 'style');
  // Exceptions are inline pragmas with a reason, scoped to one instruction.
  assert.deepEqual(hadolint.ignored, []);
  assert.ok(hadolint.trustedRegistries.length > 0);
  assert.ok(hadolint.trustedRegistries.every((registry) => typeof registry === 'string' && registry === registry.toLowerCase()));
});

test('every resolved base image, including build-argument defaults, comes from a trusted registry', () => {
  // Hadolint's DL3026 skips images held in build arguments; resolve them here.
  const trusted = new Set(hadolint.trustedRegistries);
  for (const file of files) {
    for (const image of assertVersionedDefaults(read(file))) {
      assert.ok(trusted.has(registryOf(image)), `${file}: ${image} is not from a trustedRegistries entry in .hadolint.yaml`);
    }
  }
});

test('registry resolution follows Docker reference rules', () => {
  for (const [image, registry] of [
    ['alpine:3.25', 'docker.io'], ['library/alpine:3.25', 'docker.io'], ['hadolint/hadolint:v2', 'docker.io'],
    ['docker.io/library/alpine:3.25', 'docker.io'], ['gcr.io/distroless/static:nonroot', 'gcr.io'],
    ['registry:5000/example:1.2', 'registry:5000'], ['localhost/example:1', 'localhost'],
    [`quay.io/example/app@sha256:${'a'.repeat(64)}`, 'quay.io'], ['quay.io:443/example:1', 'quay.io:443'],
  ]) assert.equal(registryOf(image), registry, image);
  assert.deepEqual(assertVersionedDefaults('ARG BASE=quay.io/example:1\nFROM ${BASE} AS build\nFROM build\nFROM scratch'), ['quay.io/example:1']);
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

test('every USER is a numeric UID, through build arguments and ENV, and the final stage is not root', () => {
  for (const file of files) assert.deepEqual(userViolations(read(file)), [], file);
  for (const accepted of [
    'FROM a\nUSER 65532:65532\n',
    'FROM a\nuser 1000\n',
    'ARG U=10\nFROM a AS build\nUSER 0\nFROM b\nARG U\nARG G=20\nUSER ${U}:$G\n',
    'FROM a\r\n  ARG U="65532"\r\n  USER ${U}:${U}\r\n',
    'FROM a\nARG U=app\nENV U=65532\nUSER ${U}:65532\n',
    'FROM a\nARG U=65532\nENV RUNTIME_USER=${U} OTHER=x\nUSER ${RUNTIME_USER}\n',
    'FROM a AS base\nENV U 1000\nFROM base\nUSER $U\n',
  ]) assert.deepEqual(userViolations(accepted), [], accepted);
  for (const rejected of [
    'FROM a\nUSER nonroot\n', 'FROM a\nUSER 10:nonroot\n', 'FROM a\nARG U=nonroot\nUSER ${U}\n',
    'ARG U=10\nFROM a\nUSER ${U}\n', 'FROM a\nUSER ${MISSING}\n', 'FROM a\nUSER 0:0\n', 'FROM a\nUSER 0\n',
    'FROM a\nUSER 10\nFROM b\n', 'FROM a\nARG U=10\nFROM b\nUSER ${U}\n',
    'FROM a\nARG U=65532\nENV U=app\nUSER ${U}:65532\n', 'FROM a AS base\nENV U=app\nFROM base\nARG U=10\nUSER ${U}\n',
    'FROM a AS base\nENV U=10\nFROM other\nUSER ${U}\n',
  ]) assert.notDeepEqual(userViolations(rejected), [], rejected);
});
