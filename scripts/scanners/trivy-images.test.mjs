import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { temporaryDirectory } from '../test-helpers.mjs';
import { collectImages, parseReport, parseStages, renderAnnotations, renderSummary, runList, runReport, toSarif } from './trivy-images.mjs';

const digest = `sha256:${'a'.repeat(64)}`;
const grafana = `grafana/grafana:1.2.3@${digest}`;
const python = 'python:9.9.9-slim';

const orchestrator = `ARG CLI=docker:1.0.0-cli@${digest}
FROM maven:1 AS builder
FROM \${CLI} AS docker_cli
FROM gcr.io/distroless/base:nonroot
COPY --from=docker_cli /out /bin
`;

function workspace(t, files = {}) {
  const root = temporaryDirectory(t, 'trivy-images-');
  const contents = {
    'compose/obs.yml': `services:\n  grafana:\n    image: ${grafana}\n`,
    'services/app/Dockerfile': 'ARG PYTHON_VERSION=9.9.9\nARG BASE=slim\nFROM python:${PYTHON_VERSION}-$BASE AS builder\nARG BASE=ignored\nFROM python:${PYTHON_VERSION}-${BASE}\n',
    'utils/orchestrator/Dockerfile': orchestrator,
    ...files,
  };
  for (const [file, source] of Object.entries(contents)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), source);
  }
  mkdirSync(join(root, 'trivy-results'));
  return root;
}

const vulnerability = (overrides = {}) => ({
  VulnerabilityID: 'CVE-2099-0001', PkgName: 'busybox', InstalledVersion: '1.0', FixedVersion: '1.1',
  Severity: 'HIGH', Title: 'Example flaw', PrimaryURL: 'https://avd.aquasec.com/nvd/cve-2099-0001', ...overrides,
});
const report = (image, vulnerabilities) => ({
  SchemaVersion: 2, ArtifactName: image,
  Results: [{ Target: image, Class: 'os-pkgs', ...(vulnerabilities && { Vulnerabilities: vulnerabilities }) }],
});

function writeReports(root, override = {}) {
  for (const { id, image } of collectImages(root)) {
    const value = Object.hasOwn(override, image) ? override[image] : report(image);
    if (value !== undefined) writeFileSync(join(root, 'trivy-results', `${id}.json`), typeof value === 'string' ? value : JSON.stringify(value));
  }
}

function runReportCaptured(root) {
  let output = '';
  const summaryPath = join(root, 'summary.md');
  const exitCode = runReport(root, { summaryPath, stdout: { write: (text) => { output += text; } } });
  return { exitCode, output, summary: readFileSync(summaryPath, 'utf8'),
    sarif: JSON.parse(readFileSync(join(root, 'trivy-results/trivy.sarif'), 'utf8')) };
}

test('images come from the observability stack, final stages and shipped stages, once each', (t) => {
  const root = workspace(t, {
    'services/other/Dockerfile': `FROM ${python}\n`,
    'utils/tool/tool.Dockerfile': 'FROM scratch\n',
    'utils/tool/node_modules/dep/Dockerfile': 'FROM ignored:1\n',
  });
  assert.deepEqual(collectImages(root), [
    { id: '01', image: grafana, file: 'compose/obs.yml', line: 3 },
    { id: '02', image: python, file: 'services/app/Dockerfile', line: 5 },
    { id: '03', image: 'gcr.io/distroless/base:nonroot', file: 'utils/orchestrator/Dockerfile', line: 4 },
    { id: '04', image: `docker:1.0.0-cli@${digest}`, file: 'utils/orchestrator/Dockerfile', line: 3 },
  ]);
  runList(root);
  assert.equal(readFileSync(join(root, 'trivy-results/images.txt'), 'utf8').split('\n')[1], `02 ${python}`);
  assert.throws(() => runList(root), /EEXIST/, 'an existing list must not be overwritten');
});

test('a final stage built on another stage resolves to that stage\'s external image', (t) => {
  const root = workspace(t, { 'services/app/Dockerfile': 'FROM --platform=$BUILDPLATFORM alpine:3 AS Base\nFROM base AS deps\nFROM deps\n' });
  assert.deepEqual(collectImages(root)[1], { id: '02', image: 'alpine:3', file: 'services/app/Dockerfile', line: 1 });
});

test('the last global assignment wins, and an unsupported one never falls back to an earlier default', () => {
  const base = (source) => parseStages(source).at(-1).base;
  assert.equal(base('ARG BASE=alpine:1\nARG OTHER=1 BASE=busybox:2\nFROM alpine:1 AS build\nFROM ${BASE}\n'), 'busybox:2');
  assert.equal(base('ARG TAG="3" NAME=app\nARG BASE=$NAME:${TAG}\nFROM ${BASE}\n'), 'app:3');
  assert.equal(base('ARG OPTIONS="-a -b" BASE=alpine:1\nFROM ${BASE}\n'), 'alpine:1', 'an unused unsupported value is harmless');
  for (const assignment of ['BASE="busybox:2 "', "BASE='busybox:2'", 'BASE=busybox\\:2', 'BASE']) {
    assert.throws(() => base(`ARG BASE=alpine:1\nARG ${assignment}\nFROM \${BASE}\n`), /cannot resolve image/, assignment);
  }
});

test('unresolved images and a missing shipped stage fail instead of shrinking the list', (t) => {
  assert.throws(() => parseStages('ARG BASE\nFROM ${BASE}\n'), /cannot resolve image/);
  assert.throws(() => parseStages('FROM app:${TAG:-latest}\n'), /cannot resolve image/);
  assert.throws(() => collectImages(workspace(t, { 'services/app/Dockerfile': '# empty\n' })), /no FROM instruction/);
  assert.throws(() => collectImages(workspace(t, { 'utils/orchestrator/Dockerfile': 'FROM alpine:3\n' })), /docker_cli no longer exists/);
});

test('one finding per vulnerability and image lists every affected package', () => {
  const findings = parseReport(report(python, [
    vulnerability({ VulnerabilityID: 'CVE-2099-0002' }),
    vulnerability(), vulnerability({ PkgName: 'ssl_client', Severity: 'CRITICAL' }), vulnerability(),
  ]), python);
  assert.deepEqual(findings.map(({ id, severity, packages }) => [id, severity, packages]), [
    ['CVE-2099-0001', 'CRITICAL', ['busybox 1.0 (fixed in 1.1)', 'ssl_client 1.0 (fixed in 1.1)']],
    ['CVE-2099-0002', 'HIGH', ['busybox 1.0 (fixed in 1.1)']],
  ]);
});

test('findings warn, exit 0 and point at the line that pins the image', (t) => {
  const root = workspace(t);
  writeReports(root, { [grafana]: report(grafana, [vulnerability({ Severity: 'CRITICAL', PrimaryURL: 'javascript:alert(1)' })]), [python]: report(python, [vulnerability()]) });
  const { exitCode, output, summary, sarif } = runReportCaptured(root);
  assert.equal(exitCode, 0);
  assert.equal(output, '::warning title=Trivy image findings::1 critical and 1 high fixable vulnerabilities in 2 images; see the job summary.\n');
  assert.match(summary, /\| grafana\/grafana:1\.2\.3 \| compose\/obs\.yml:3 \| 1 \| 0 \|/);
  assert.match(summary, /#### Critical/);
  const [run] = sarif.runs;
  assert.equal(run.tool.driver.rules.length, 1, 'a vulnerability shared by images is one rule');
  assert.equal(run.tool.driver.rules[0].properties['security-severity'], '9.5', 'the rule keeps the highest severity');
  assert.equal(run.tool.driver.rules[0].helpUri, undefined, 'only https links are kept');
  assert.deepEqual(run.results.map(({ level, locations }) => [level, locations[0].physicalLocation.artifactLocation.uri, locations[0].physicalLocation.region.startLine]),
    [['error', 'compose/obs.yml', 3], ['warning', 'services/app/Dockerfile', 5]]);
});

test('a clean scan exits 0 without annotations', (t) => {
  const root = workspace(t);
  writeReports(root);
  const { exitCode, output, sarif } = runReportCaptured(root);
  assert.deepEqual([exitCode, output, sarif.runs[0].results], [0, '', []]);
});

test('an image without a trustworthy report fails the step and is never shown as clean', (t) => {
  const untrusted = {
    missing: undefined, malformed: '{', 'another image': report('other:1'), 'nothing recognized': { ...report(python), Results: [] },
    'no results': { SchemaVersion: 2, ArtifactName: python }, 'new schema': { ...report(python), SchemaVersion: 3 },
    'empty result': { ...report(python), Results: [{}] }, 'null result': { ...report(python), Results: [null] },
    'malformed result beside a valid one': { ...report(python), Results: [...report(python).Results, { Target: python }] },
    'vulnerabilities not a list': report(python, { length: 0 }), 'null vulnerability': report(python, [null]),
    'incomplete entry': report(python, [vulnerability({ FixedVersion: undefined })]),
    'unknown severity': report(python, [vulnerability({ Severity: 'toString' })]),
  };
  for (const [name, value] of Object.entries(untrusted)) {
    const root = workspace(t);
    writeReports(root, { [python]: value, [grafana]: report(grafana, [vulnerability()]) });
    const { exitCode, output, summary } = runReportCaptured(root);
    assert.equal(exitCode, 2, name);
    assert.match(output, /^::error title=Trivy scan incomplete::python:9\.9\.9-slim: /m, name);
    assert.match(output, /^::warning title=Trivy image findings::0 critical and 1 high/m, `${name}: other findings stay visible`);
    assert.match(summary, /\| python:9\.9\.9-slim \| services\/app\/Dockerfile:5 \| \*\*not scanned:\*\* /, name);
  }
});

test('report text cannot inject workflow commands or Markdown', () => {
  const results = [{ id: '01', image: python, file: 'services/app/Dockerfile', line: 5, error: 'bad\n::set-output name=x::%0A',
    findings: parseReport(report(python, [vulnerability({ Severity: 'CRITICAL', PkgName: 'a|b\n<img>' })]), python) }];
  assert.equal(renderAnnotations(results).split('\n').filter((line) => line.startsWith('::')).length, 2);
  assert.doesNotMatch(renderAnnotations(results), /%/);
  assert.doesNotMatch(renderSummary(results), /<img>|a\|b/);
  assert.equal(toSarif(results).runs[0].results.length, 1);
});

test('linked report paths are rejected', (t) => {
  const root = workspace(t);
  writeReports(root, { [python]: undefined });
  const outside = join(root, 'outside.json');
  writeFileSync(outside, JSON.stringify(report(python)));
  try {
    symlinkSync(outside, join(root, 'trivy-results/02.json'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Creating symlinks needs elevation here');
    throw error;
  }
  assert.equal(runReportCaptured(root).exitCode, 2);
  const linked = workspace(t);
  writeReports(linked);
  symlinkSync(join(linked, 'escaped.sarif'), join(linked, 'trivy-results/trivy.sarif'));
  assert.throws(() => runReportCaptured(linked), /EEXIST/);
  assert.equal(existsSync(join(linked, 'escaped.sarif')), false);
});

const script = fileURLToPath(new URL('../../.github/actions/trivy/scan.sh', import.meta.url)).replaceAll('\\', '/');
const skip = spawnSync('bash', ['--version'], { encoding: 'utf8' }).error?.code === 'ENOENT'
  ? 'Bash is required to execute the Trivy action entrypoint' : false;

// Stand-in for the pinned scanner: logs its arguments and fails for images
// named in FAKE_FAIL, after writing a partial report. FAKE_FAIL_ONCE fails once.
const fakeTrivy = `#!/bin/sh
[ "$1" = --version ] && { echo 'Version: 0.0.0-test'; exit 0; }
echo "$*" >> calls.log
output=''; last=''
for argument in "$@"; do [ "$last" = --output ] && output=$argument; last=$argument; done
[ -n "$output" ] || exit "\${FAKE_DB_STATUS:-0}"
echo '{}' > "$output"
[ "$last" = "$FAKE_FAIL" ] && exit 1
if [ "$last" = "$FAKE_FAIL_ONCE" ] && [ ! -e failed-once ]; then : > failed-once; exit 1; fi
exit 0
`;

function scan(root, list, env = {}, args = ['trivy-results']) {
  mkdirSync(join(root, '.bin'));
  writeFileSync(join(root, '.bin/trivy'), fakeTrivy);
  chmodSync(join(root, '.bin/trivy'), 0o755);
  writeFileSync(join(root, 'calls.log'), '');
  if (list !== undefined) writeFileSync(join(root, 'trivy-results/images.txt'), list);
  const result = spawnSync('bash', ['--noprofile', '--norc', '-c', `export PATH="$PWD/.bin:$PATH"; exec sh "${script}" "$@"`, 'scan', ...args], {
    cwd: root, encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, TRIVY_RETRY_DELAY: '0', FAKE_FAIL: '', FAKE_FAIL_ONCE: '', ...env },
  });
  const calls = readFileSync(join(root, 'calls.log'), 'utf8').split('\n').filter(Boolean);
  return { ...result, databases: calls.filter((call) => call.includes('-db-only')), scans: calls.filter((call) => call.includes('--output')) };
}

test('the entrypoint downloads both databases, then scans each listed image from its registry', { skip }, (t) => {
  const root = workspace(t);
  const result = scan(root, '01 a:1\n02 b/c:2\n');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.databases.length, 2);
  assert.equal(result.scans.length, 2);
  // The two spaces are the empty --config value, which disables a workspace trivy.yaml.
  for (const call of [...result.databases, ...result.scans]) assert.ok(call.startsWith('image --config  --cache-dir '), call);
  for (const call of result.scans) {
    for (const flag of ['--image-src remote', '--severity HIGH,CRITICAL', '--ignore-unfixed', '--scanners vuln', '--skip-db-update', '--disable-telemetry']) assert.ok(call.includes(flag), flag);
  }
  assert.ok(existsSync(join(root, 'trivy-results/01.json')) && existsSync(join(root, 'trivy-results/02.json')));
});

test('a failed image is retried, loses its partial report and fails the action after the others ran', { skip }, (t) => {
  const failed = workspace(t);
  const result = scan(failed, '01 bad:1\n02 good:2\n', { FAKE_FAIL: 'bad:1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error title=Trivy scan failed::bad:1/);
  assert.equal(result.scans.filter((call) => call.endsWith('bad:1')).length, 2);
  assert.equal(existsSync(join(failed, 'trivy-results/01.json')), false);
  assert.equal(existsSync(join(failed, 'trivy-results/02.json')), true);
  const recovered = scan(workspace(t), '01 flaky:1\n', { FAKE_FAIL_ONCE: 'flaky:1' });
  assert.equal(recovered.status, 0, recovered.stdout);
  const database = scan(workspace(t), '01 a:1\n', { FAKE_DB_STATUS: '1' });
  assert.notEqual(database.status, 0);
  assert.equal(database.scans.length, 0);
});

test('the entrypoint rejects unsafe lists and directories before any scan', { skip }, (t) => {
  for (const list of [undefined, '', '01 -option\n', "01 a:1'\n", '01 a:1 b:2\n', '1 a:1\n', '01 a:1\n../x a:1\n', '01 $(id)\n']) {
    const result = scan(workspace(t), list);
    assert.equal(result.status, 2, JSON.stringify(list));
    assert.equal(result.databases.length + result.scans.length, 0);
  }
  for (const directory of ['', '../trivy-results', '/tmp', '-x', 'a b', 'missing']) {
    assert.equal(scan(workspace(t), '01 a:1\n', {}, [directory]).status, 2, directory);
  }
  assert.equal(scan(workspace(t), '01 a:1\n', {}, []).status, 2);
});
