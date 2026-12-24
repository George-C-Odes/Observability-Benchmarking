import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scriptLinter } from './check.mjs';
import { checkSuppressionText, checkSuppressions } from './suppressions.mjs';

const coveredHelper = 'scripts/ci/workflow-action-versions.mjs';

test('the script quality CLI checks the repository from another working directory', () => {
  const script = new URL('./check.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [fileURLToPath(script)], {
    cwd: fileURLToPath(new URL('.', script)), encoding: 'utf8', timeout: 90_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('the quality gate rejects excessive cognitive complexity and control regexes', async () => {
  const linter = scriptLinter();
  const [complex] = await linter.lintText('function example(a) {' + 'if (a) {'.repeat(6) + 'a();' + '}'.repeat(6) + '}', { filePath: coveredHelper });
  assert.ok(complex.messages.some((message) => message.ruleId === 'sonarjs/cognitive-complexity'));
  const [control] = await linter.lintText(String.raw`const bad = /[\x00]/;`, { filePath: coveredHelper });
  assert.ok(control.messages.some((message) => message.ruleId === 'no-control-regex'));
  const [simple] = await linter.lintText('function example(a) { if (a) return a; return null; }', { filePath: coveredHelper });
  assert.equal(simple.errorCount, 0);
});

test('the quality gate catches the original polynomial backtracking in any production helper', async () => {
  const linter = scriptLinter();
  const original = String.raw`content.matchAll(/^[ \t]*(?:-[ \t]+)?uses:[ \t]+(['"]?)([^\s#'"]+)\1([ \t]+#[^\r\n]*)?[ \t]*\r?$/gm);`;
  for (const filePath of [coveredHelper, 'scripts/new-helper.mjs']) {
    const [result] = await linter.lintText(original, { filePath });
    assert.ok(result.messages.some((message) => message.ruleId === 'regexp/no-super-linear-backtracking'), filePath);
  }
  const [current] = await linter.lintFiles([coveredHelper]);
  assert.equal(current.errorCount, 0, JSON.stringify(current.messages));
});

test('the quality gate rejects commands that PATH resolves in production helpers', async () => {
  const linter = scriptLinter();
  const lint = async (call, filePath = 'scripts/new-helper.mjs') => {
    const [result] = await linter.lintText(`import childProcess, { spawn, spawnSync, execFileSync } from 'node:child_process'; ${call}`, { filePath });
    return result.messages.map((message) => message.ruleId);
  };
  for (const call of ["spawnSync('docker', args)", "spawn('git', args)", "execFileSync('npm', args)", "childProcess.spawnSync('docker', args)"]) {
    assert.deepEqual(await lint(call), ['sonarjs/no-os-command-from-path'], call);
  }
  for (const call of ["spawnSync('/usr/bin/docker', args)", 'spawnSync(process.execPath, args)', 'spawnSync(findDocker(), args)']) {
    assert.deepEqual(await lint(call), [], call);
  }
  // Tests run the tools of the machine they are on.
  assert.deepEqual(await lint("spawnSync('bash', args)", 'scripts/ci/new.test.mjs'), []);
});

test('the quality gate requires explicit sort comparators without type services', async () => {
  const linter = scriptLinter();
  for (const expression of ['values.sort()', 'values.toSorted()', "values['sort']()", "values['toSorted']()", 'values?.sort()']) {
    const [result] = await linter.lintText(expression, { filePath: coveredHelper });
    assert.ok(result.messages.some((message) => message.ruleId === 'no-restricted-syntax'), expression);
  }
  for (const expression of ['values.sort((a, b) => a.localeCompare(b))', 'values.toSorted((a, b) => a - b)']) {
    const [result] = await linter.lintText(expression, { filePath: coveredHelper });
    assert.equal(result.errorCount, 0, expression);
  }
});

test('the quality gate rejects raw position-search ordering comparisons in tests', async () => {
  const linter = scriptLinter();
  const filePath = 'scripts/ci/new-policy.test.mjs';
  // Each passes when x is missing (-1), whatever the other operand, call spelling or search.
  const vacuous = [
    'a.indexOf(x) < a.indexOf(y)', 'gate > a.indexOf(name)', 'a.indexOf(x) <= end', 'a.indexOf(x) < 100',
    '5 > a.indexOf(x)', 'a.indexOf(x) < -2 + 3', 'a.indexOf(x) <= 0', '0 >= a.indexOf(x)', 'a.indexOf(x) >= -1',
    "a['indexOf'](x) < 100", 'a?.indexOf(x) < end', "a?.['indexOf'](x) < end",
    'a.lastIndexOf(x) < 3', 'rules.findIndex(match) < end', 'rules.findLastIndex(match) < end',
    // An offset moves the -1, so even a comparison with 0 can pass for a missing marker.
    'a.indexOf(x) + 1 < a.indexOf(y) + 1', 'a.indexOf(x) - 1 < end', 'a.indexOf(x) + 1 >= 0',
  ];
  for (const expression of vacuous) {
    const [result] = await linter.lintText(`assert.ok(${expression})`, { filePath });
    assert.ok(result.messages.some((message) => message.ruleId === 'no-restricted-syntax'), expression);
  }
  // The four exact presence and absence checks, in both operand orders.
  const presence = [
    'a.indexOf(x) >= 0', 'a.indexOf(x) > -1', 'a.indexOf(x) < 0', 'a.indexOf(x) <= -1',
    '0 <= a.indexOf(x)', '-1 < a.indexOf(x)', '0 > a.indexOf(x)', '-1 >= a.indexOf(x)',
    "a['indexOf'](x) >= 0", 'rules.findIndex(match) < 0', 'a.indexOf(x) === -1',
  ];
  for (const expression of [...presence.map((check) => `assert.ok(${check})`), 'assertInOrder(a, [x, y])']) {
    const [result] = await linter.lintText(expression, { filePath });
    assert.equal(result.errorCount, 0, expression);
  }
});

test('the quality gate rejects RegExp patterns built from function parameters like Semgrep does', async () => {
  const linter = scriptLinter();
  const rule = 'local/no-parameter-regexp';
  const hits = async (code, filePath = 'scripts/new-helper.mjs') => {
    const [result] = await linter.lintText(code, { filePath });
    return result.messages.filter((message) => message.ruleId === rule).length;
  };
  // The original observability-versions.mjs code that Semgrep flagged on CI.
  const original = [
    'function escapeRegExp(value) {',
    "  return value.replaceAll(/[.*+?^${}()|[\\]\\\\/]/g, '\\\\$&');",
    '}',
    'export function imagePattern(image) {',
    '  return new RegExp(String.raw`^ {4}image: ${escapeRegExp(image)}:(v?)(\\d+\\.\\d+\\.\\d+)\\r?$`, \'gm\');',
    '}',
  ].join('\n');
  assert.equal(await hits(original), 1);
  assert.equal(await hits(original, 'scripts/versions/observability-versions.mjs'), 1);
  for (const code of [
    'export const f = (key) => RegExp(key);',
    'export function f({ key }) { return new RegExp(`^${key}$`); }',
    'export function f(key = "a") { return new RegExp(key.trim(), "g"); }',
    // A pragma for another rule does not acknowledge this one.
    'export function f(key) {\n  // nosemgrep: some.other.rule\n  return new RegExp(key);\n}',
  ]) assert.equal(await hits(code), 1, code);
  for (const code of [
    'const pin = /^image: (grafana\\/(?:loki|tempo)):(\\d+)$/gm;\nexport const f = (text, image) => [...text.matchAll(pin)].filter((m) => m[1] === image);',
    'export const f = () => new RegExp("^a$");',
    'const KEYS = ["A"];\nexport const f = () => KEYS.map((name) => name.length);',
    'for (const key of ["A"]) new RegExp(`${key}:`);',
    'export function f(key) {\n  // Fixed table input.\n  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp\n  return new RegExp(key);\n}',
  ]) assert.equal(await hits(code), 0, code);
  const [current] = await linter.lintFiles(['scripts/versions/observability-versions.mjs']);
  assert.equal(current.errorCount, 0, JSON.stringify(current.messages));
  // Semgrep scans tests too: the callback form it flagged in renovate-framework-sync.test.mjs (PR #687).
  const flaggedTest = 'const fileExpressions = managerFilePatterns.map((pattern) => new RegExp(pattern.slice(1, -1)));';
  for (const filePath of ['scripts/versions/renovate-framework-sync.test.mjs', 'scripts/new-policy.test.mjs']) {
    assert.equal(await hits(flaggedTest, filePath), 1, filePath);
  }
});

test('nosemgrep pragmas keep a justification, an intact rule list and the flagged line', () => {
  const text = (...lines) => lines.join('\n');
  const ok = text('// Repository-owned input.', '// nosemgrep: a.b.c, d.e.f', 'call();', '# Fixed path.', '# nosemgrep', 'parse()');
  assert.deepEqual(checkSuppressionText(ok, 'ok'), []);
  // The Spotless/google-java-format wrap that broke the orchestrator build.
  const wrapped = checkSuppressionText(
    text('    // Validated argv.', '    // nosemgrep:', '    // java.lang.security.audit.rule.rule', '    new ProcessBuilder(argv);'),
    'Wrapped.java',
  );
  assert.ok(wrapped.some((problem) => problem.includes('empty or malformed')), wrapped.join('\n'));
  assert.ok(wrapped.some((problem) => problem.includes('must be the flagged code')), wrapped.join('\n'));
  assert.match(checkSuppressionText(text('const a = 1;', '// nosemgrep: x.y', 'call();'), 'bare.mjs')[0], /justification/);
  assert.match(checkSuppressionText(text('// Why.', '// nosemgrep x.y', 'call();'), 'colon.mjs')[0], /bare or followed/);
  assert.match(checkSuppressionText(text('// Why.', '// nosemgrep: x.y', '', 'call();'), 'gap.mjs')[0], /flagged code/);
});

test('the suppression walk scans source directories and skips generated ones', () => {
  const root = mkdtempSync(join(tmpdir(), 'suppressions-'));
  try {
    const bad = ['const a = 1;', '// nosemgrep', 'call();'].join('\n');
    for (const dir of ['scripts/coverage', '.github/workflows', 'node_modules/pkg', 'svc/target', '.venv-apm/lib']) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'file.mjs'), bad);
    }
    writeFileSync(join(root, 'scripts/coverage/notes.md'), bad);
    const files = checkSuppressions(root).map((problem) => problem.split(':')[0]);
    assert.deepEqual(files.toSorted((a, b) => a.localeCompare(b)), ['.github/workflows/file.mjs', 'scripts/coverage/file.mjs']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('every repository nosemgrep pragma follows the suppression convention', () => {
  assert.deepEqual(checkSuppressions(fileURLToPath(new URL('../../', import.meta.url))), []);
});
