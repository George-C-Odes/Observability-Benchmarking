import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { modules } from '../coverage/java-modules.mjs';
import { aggregatorPom, mergeConfigLines, writeReactor } from './codeql-java-reactor.mjs';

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
  const out = path.join(root, 'out');
  const pomPath = writeReactor(out, ['services/java/one/jvm', 'services/java/two/jvm', 'utils/orchestrator'], root);
  assert.equal(pomPath, path.join(out, 'pom.xml'));
  assert.equal(readFileSync(path.join(out, '.mvn', 'jvm.config'), 'utf8'),
    '--sun-misc-unsafe-memory-access=allow\n--add-opens=java.base/java.lang=ALL-UNNAMED\n');
  assert.equal(readFileSync(path.join(out, '.mvn', 'maven.config'), 'utf8'), '-Dquarkus.analytics.disabled=true\n');
  assert.equal((readFileSync(pomPath, 'utf8').match(/<module>/g) || []).length, 3);
  assert.throws(() => writeReactor('relative/dir', [], root), /absolute/);
});

test('reactor refuses linked output targets', (t) => {
  const root = fixture(t);
  mkdirSync(path.join(root, 'services/java/one/jvm'), { recursive: true });
  const outside = path.join(root, 'outside');
  mkdirSync(outside);
  try {
    symlinkSync(outside, path.join(root, 'out'), 'junction');
  } catch {
    t.skip('Directory links are unavailable on this platform');
    return;
  }
  assert.throws(() => writeReactor(path.join(root, 'out'), ['services/java/one/jvm'], root), /Refusing linked output/);
  assert.equal(existsSync(path.join(outside, 'pom.xml')), false);
});

test('repository inventory produces a reactor covering every JVM module', (t) => {
  const out = path.join(fixture(t), 'reactor');
  const pom = readFileSync(writeReactor(out), 'utf8');
  assert.equal((pom.match(/<module>/g) || []).length, modules.length);
  for (const module of modules) assert.ok(pom.includes(`${module.module_dir}</module>`), module.module_dir);
});
