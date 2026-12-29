import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { parseColonEnv, resolveRepoPath } from '../readmes/render-readmes.mjs';
import { temporaryDirectory } from '../test-helpers.mjs';
import { syncBuildImageRuns, syncBuildImageXml } from './sync-build-img-runs.mjs';

const readRun = (name) => readFileSync(resolveRepoPath(`.run/[build-img] ${name}.run.xml`), 'utf8');
const variables = parseColonEnv(readFileSync(resolveRepoPath('compose/.env'), 'utf8'));
const newVersions = Object.fromEntries(Object.keys(variables)
  .filter((key) => key.endsWith('_VERSION')).map((key) => [key, '91.3.5']));
newVersions.JAVA_MAJOR_VERSION = '26';
newVersions.NODE_MAJOR_VERSION = '28';
newVersions.NODE_MINOR_PATCH_VERSION = '0.1';
newVersions.DJANGO_VERSION = '92.4.6';
newVersions.PYTHON_VERSION = '93.5.7';

test('Micronaut updates the tag, version argument and build name while preserving Docker settings', () => {
  const original = readRun('Micronaut JVM');
  const actual = syncBuildImageXml(original, newVersions);
  assert.ok(actual.includes('value="micronaut-jvm:91.3.5-java26"'));
  assert.match(actual, /name="name" value="MICRONAUT_VERSION"\s*\/>\s*<option name="value" value="91\.3\.5"/);
  const withoutNotice = (xml) => xml.replace(/^.*<!-- Versions:.*-->\r?\n/m, '');
  assert.equal(withoutNotice(actual), withoutNotice(original).replaceAll(variables.MICRONAUT_VERSION, '91.3.5').replaceAll(`-java${variables.JAVA_MAJOR_VERSION}`, '-java26'));
  assert.equal(syncBuildImageXml(actual, newVersions), actual);
});

test('Django image tags and build names use Django while build arguments use Python', () => {
  for (const name of ['Platform', 'Reactive']) {
    const actual = syncBuildImageXml(readRun(`Django ${name}`), newVersions);
    const image = `django-${name.toLowerCase()}:92.4.6-python93.5`;
    assert.equal(actual.split(`value="${image}"`).length - 1, 2);
    assert.match(actual, /name="name" value="PYTHON_VERSION"\s*\/>\s*<option name="value" value="93\.5\.7"/);
  }
});

test('shared build names and Spring profile and virtual-thread arguments are preserved', () => {
  const spark = syncBuildImageXml(readRun('Spark JVM Virtual'), newVersions);
  assert.ok(spark.includes('value="spark-jvm-virtual:91.3.5-java26"'));
  assert.ok(spark.includes('value="spark-jvm:91.3.5-java26"'));
  const spring = syncBuildImageXml(readRun('Spring NATIVE Tomcat Virtual'), newVersions);
  assert.match(spring, /name="name" value="PROFILE"\s*\/>\s*<option name="value" value="tomcat"/);
  assert.match(spring, /name="name" value="VIRTUAL_ENABLED"\s*\/>\s*<option name="value" value="true"/);
});

test('Pekko builds sync independent HTTP and Core pins while tags follow HTTP', () => {
  const original = readRun('Pekko JVM');
  const versions = { JAVA_MAJOR_VERSION: '26', PEKKO_VERSION: '91.3.5', PEKKO_CORE_VERSION: '92.4.6' };
  const actual = syncBuildImageXml(original, versions);
  assert.equal(actual.split('value="pekko-jvm:91.3.5-java26"').length - 1, 2);
  assert.match(actual, /name="name" value="PEKKO_VERSION"\s*\/>\s*<option name="value" value="91\.3\.5"/);
  assert.match(actual, /name="name" value="PEKKO_CORE_VERSION"\s*\/>\s*<option name="value" value="92\.4\.6"/);
  assert.equal(syncBuildImageXml(actual, versions), actual);
  assert.equal(syncBuildImageXml(actual, { ...versions, PEKKO_CORE_VERSION: '93.0.0' }), actual.replace('value="92.4.6"', 'value="93.0.0"'));
  assert.throws(() => syncBuildImageXml(original, { JAVA_MAJOR_VERSION: '26', PEKKO_VERSION: '91.3.5' }), /PEKKO_CORE_VERSION/);
});

test('every versioned build configuration can be updated from env values', () => {
  const files = readdirSync(resolveRepoPath('.run')).filter((file) => file.startsWith('[build-img]') && file.endsWith('.run.xml'));
  const nextVersion = JSON.parse(readFileSync(resolveRepoPath('utils/nextjs-dash/package.json'), 'utf8')).dependencies.next;
  let versionedCount = 0;
  for (const file of files) {
    const original = readFileSync(resolveRepoPath(`.run/${file}`), 'utf8');
    const actual = syncBuildImageXml(original, newVersions);
    if (file.includes('Wrk2') || file.includes('PRUNE')) {
      assert.equal(actual, original, file);
      continue;
    }
    versionedCount += 1;
    const imageVersion = file.includes('Django') ? '92.4.6-python93.5' : file.includes('Next.js') ? `${nextVersion}-node${newVersions.NODE_MAJOR_VERSION}` : file.includes('Go') ? '91.3.5' : '91.3.5-java26';
    assert.ok(actual.includes(`:${imageVersion}"`), file);
    for (const [, key] of original.matchAll(/name="name" value="([A-Z_]+_VERSION)"/g)) {
      assert.ok(actual.includes(`<option name="value" value="${newVersions[key]}" />`), `${file}: ${key}`);
    }
    assert.equal(syncBuildImageXml(actual, newVersions), actual, file);
  }
  assert.ok(versionedCount >= 26);
});

test('utility builds and cache pruning are unchanged without any version values', () => {
  for (const name of ['Wrk2', '~_PRUNE_ Docker Cache']) {
    const xml = readRun(name);
    assert.equal(syncBuildImageXml(xml, {}), xml);
  }
});

test('missing and invalid versions fail, and ambiguous image versions require an explicit mapping', () => {
  const xml = readRun('Micronaut JVM');
  for (const value of [undefined, '', '5.0 # comment', '5.0" />', '5'.repeat(130)]) {
    assert.throws(() => syncBuildImageXml(xml, { JAVA_MAJOR_VERSION: '26', MICRONAUT_VERSION: value }), /Missing or invalid version MICRONAUT_VERSION|exceeds 128/);
  }
  assert.throws(() => syncBuildImageXml(readRun('Django Platform'), { PYTHON_VERSION: '3.13.1' }), /DJANGO_VERSION/);
  const unknownVersionArg = xml.replace('value="BUILDKIT_BUILD_NAME"', 'value="OTHER_VERSION"');
  assert.throws(() => syncBuildImageXml(unknownVersionArg, newVersions), /OTHER_VERSION/);
  const missingTag = xml.replace('name="imageTag"', 'name="unexpectedTag"');
  assert.throws(() => syncBuildImageXml(missingTag, newVersions), /exactly one imageTag option/);
});

test('configurations that would not build a managed Dockerfile image are rejected', () => {
  const xml = readRun('Micronaut JVM');
  for (const [from, to, message] of [
    ['<deployment type="dockerfile"', '<deployment type="docker-image"', /Dockerfile build configuration/],
    ['value="micronaut-jvm:', 'value="other-image:', /Unknown managed image: other-image/],
    ['value="wrk2:latest"', 'value="wrk2:4"', /Unknown managed image: wrk2/],
    ['name="imageTag" value=', 'name="imageTag" other=', /Missing value attribute for imageTag/],
  ]) {
    const original = from.includes('wrk2') ? readRun('Wrk2') : xml;
    const changed = original.replace(from, to);
    assert.notEqual(changed, original, from);
    assert.throws(() => syncBuildImageXml(changed, newVersions), message);
  }
});

test('a configuration without the version notice gets it once, with its own line endings', () => {
  const plain = readRun('Micronaut JVM').replaceAll('\r\n', '\n').replace(/^.*<!-- Versions:.*-->\n/m, '');
  assert.doesNotMatch(plain, /<!-- Versions:/);
  for (const newline of ['\n', '\r\n']) {
    const actual = syncBuildImageXml(plain.replaceAll('\n', newline), newVersions);
    const [component, notice, configuration] = actual.split(newline);
    assert.match(component, /^<component [^>]*>$/);
    assert.match(notice, /^ {2}<!-- Versions: .*-->$/);
    assert.match(configuration, /^ {2}<configuration /);
    assert.equal(actual.split('<!-- Versions:').length - 1, 1);
    assert.equal(syncBuildImageXml(actual, newVersions), actual);
  }
});

function fixture(t) {
  const directory = temporaryDirectory(t, 'sync-build-img-runs-');
  const envPath = path.join(directory, '.env');
  writeFileSync(envPath, '#MICRONAUT_VERSION: 0.0.0\r\nMICRONAUT_VERSION: 91.3.5\r\nJAVA_MAJOR_VERSION: 26\r\n');
  return { directory, envPath };
}

test('check detects drift without writes; generation is scoped, repeatable and skips unchanged files', (t) => {
  const { directory, envPath } = fixture(t);
  const file = path.join(directory, '[build-img] Micronaut JVM.run.xml');
  const excluded = path.join(directory, '[run] Micronaut JVM.run.xml');
  const original = readRun('Micronaut JVM').replace(/\r?\n/g, '\r\n');
  writeFileSync(file, original);
  writeFileSync(excluded, original);
  assert.throws(() => syncBuildImageRuns({ envPath, runDirectory: directory, check: true }), /out of date/);
  assert.equal(readFileSync(file, 'utf8'), original);
  const results = syncBuildImageRuns({ envPath, runDirectory: directory });
  assert.equal(results.length, 1);
  assert.equal(results[0].changed, true);
  assert.equal(readFileSync(excluded, 'utf8'), original);
  assert.match(readFileSync(file, 'utf8'), /\r\n {2}<!-- Versions:/);
  assert.equal(syncBuildImageRuns({ envPath, runDirectory: directory, check: true })[0].changed, false);
  assert.equal(syncBuildImageRuns({ envPath, runDirectory: directory })[0].changed, false);
});

test('a directory without build configurations is an error rather than an empty success', (t) => {
  const { directory, envPath } = fixture(t);
  writeFileSync(path.join(directory, '[run] Micronaut JVM.run.xml'), readRun('Micronaut JVM'));
  assert.throws(() => syncBuildImageRuns({ envPath, runDirectory: directory }), /No \[build-img] run configurations found/);
});

test('a missing version prevents writes to every configuration in the batch', (t) => {
  const { directory, envPath } = fixture(t);
  const firstPath = path.join(directory, '[build-img] A.run.xml');
  const original = readRun('Micronaut JVM');
  writeFileSync(firstPath, original);
  writeFileSync(path.join(directory, '[build-img] B.run.xml'), readRun('Quarkus JVM'));
  assert.throws(() => syncBuildImageRuns({ envPath, runDirectory: directory }), /B\.run\.xml:.*QUARKUS_VERSION/);
  assert.equal(readFileSync(firstPath, 'utf8'), original);
});
