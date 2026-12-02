import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { modules } from '../coverage/java-modules.mjs';
import { aggregatorPom, mergeConfigLines, reactorDirectoryName, writeReactor } from './codeql-java-reactor.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'codeql-reactor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('config lines are merged once each in first-seen order', () => {
  assert.deepEqual(mergeConfigLines(['--a\r\n--b\n', '', '  --b  \n\n--c\n', '--a']), ['--a', '--b', '--c']);
  assert.deepEqual(mergeConfigLines(['', '\n']), []);
});

test('aggregator lists every inventory module relative to its own directory', () => {
  const root = path.resolve('/repo');
  const pom = aggregatorPom(['services/java/a/jvm', 'utils/orchestrator'], path.join(root, 'tmp', 'reactor'), root);
  assert.match(pom, /<packaging>pom<\/packaging>/);
  assert.deepEqual([...pom.matchAll(/<module>([^<]+)<\/module>/g)].map((match) => match[1]),
    ['../../services/java/a/jvm', '../../utils/orchestrator']);
  assert.throws(() => aggregatorPom([], root, root), /At least one/);
  assert.throws(() => aggregatorPom(['services/java/a b'], root, root), /Unsupported module path/);
});

test('reactor keeps each module JVM and Maven setting and writes only fixed files', (t) => {
  const root = fixture(t);
  for (const [moduleDir, jvm, maven] of [
    ['services/java/one/jvm', '--sun-misc-unsafe-memory-access=allow\n', null],
    ['services/java/two/jvm', '--sun-misc-unsafe-memory-access=allow\n--add-opens=java.base/java.lang=ALL-UNNAMED\n',
      '-Dquarkus.analytics.disabled=true\n'],
    ['utils/orchestrator', null, null],
  ]) {
    mkdirSync(path.join(root, moduleDir, '.mvn'), { recursive: true });
    if (jvm) writeFileSync(path.join(root, moduleDir, '.mvn', 'jvm.config'), jvm);
    if (maven) writeFileSync(path.join(root, moduleDir, '.mvn', 'maven.config'), maven);
  }
  const out = path.join(root, reactorDirectoryName);
  const pomPath = writeReactor({ root,
    moduleDirs: ['services/java/one/jvm', 'services/java/two/jvm', 'utils/orchestrator'] });
  assert.equal(pomPath, path.join(out, 'pom.xml'));
  assert.equal(readFileSync(path.join(out, '.mvn', 'jvm.config'), 'utf8'),
    '--sun-misc-unsafe-memory-access=allow\n--add-opens=java.base/java.lang=ALL-UNNAMED\n');
  assert.equal(readFileSync(path.join(out, '.mvn', 'maven.config'), 'utf8'), '-Dquarkus.analytics.disabled=true\n');
  assert.deepEqual([...readFileSync(pomPath, 'utf8').matchAll(/<module>([^<]+)<\/module>/g)].map((match) => match[1]),
    ['../services/java/one/jvm', '../services/java/two/jvm', '../utils/orchestrator']);
});

test('reactor refuses linked output targets', (t) => {
  const root = fixture(t);
  mkdirSync(path.join(root, 'services/java/one/jvm'), { recursive: true });
  const outside = path.join(root, 'outside');
  mkdirSync(outside);
  try {
    symlinkSync(outside, path.join(root, reactorDirectoryName), 'junction');
  } catch {
    t.skip('Directory links are unavailable on this platform');
    return;
  }
  assert.throws(() => writeReactor({ root, moduleDirs: ['services/java/one/jvm'] }), /Refusing linked output/);
  assert.equal(existsSync(path.join(outside, 'pom.xml')), false);
});

test('reactor refuses a dangling directory link without creating its target', (t) => {
  const root = fixture(t);
  mkdirSync(path.join(root, 'services/java/one/jvm'), { recursive: true });
  const missing = path.join(root, 'missing-target');
  try {
    symlinkSync(missing, path.join(root, reactorDirectoryName), 'junction');
  } catch {
    t.skip('Directory links are unavailable on this platform');
    return;
  }
  assert.throws(() => writeReactor({ root, moduleDirs: ['services/java/one/jvm'] }), /Refusing linked output/);
  assert.equal(existsSync(missing), false, 'The link target must not be created');
});

test('reactor refuses a dangling file link at pom.xml without writing through it', (t) => {
  const root = fixture(t);
  mkdirSync(path.join(root, 'services/java/one/jvm'), { recursive: true });
  mkdirSync(path.join(root, reactorDirectoryName));
  const outsideFile = path.join(root, 'outside-pom.xml');
  try {
    symlinkSync(outsideFile, path.join(root, reactorDirectoryName, 'pom.xml'), 'file');
  } catch {
    t.skip('File symbolic links need extra privileges on this platform');
    return;
  }
  assert.throws(() => writeReactor({ root, moduleDirs: ['services/java/one/jvm'] }), /Refusing linked output/);
  assert.equal(existsSync(outsideFile), false, 'Nothing is written through the dangling link');
});

test('repository inventory produces a reactor covering every JVM module', (t) => {
  const root = fixture(t);
  const pom = readFileSync(writeReactor({ root, moduleDirs: modules.map((module) => module.module_dir) }), 'utf8');
  assert.equal((pom.match(/<module>/g) || []).length, modules.length);
  for (const module of modules) assert.ok(pom.includes(`${module.module_dir}</module>`), module.module_dir);
});

test('the CLI accepts no path or other arguments', () => {
  const script = fileURLToPath(new URL('./codeql-java-reactor.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '../../outside'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /takes no arguments/);
});
