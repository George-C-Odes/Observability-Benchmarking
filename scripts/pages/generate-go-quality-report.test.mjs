import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { temporaryDirectory } from '../test-helpers.mjs';
import { buildGoQualityReport, generateGoQualityReport, parseLintReport } from './generate-go-quality-report.mjs';

const issue = (overrides = {}) => ({
  FromLinter: 'gosec', Text: 'message', Severity: 'error',
  Pos: { Filename: 'internal/a.go', Line: 4, Column: 2 }, ...overrides,
});
const build = (lintRaw, env = {}) => buildGoQualityReport({ cwd: '/module', lintRaw, env, timestamp: 'TS' });

test('missing, corrupt, or issue-bearing lint output can never render as a pass', () => {
  for (const [raw, label] of [[null, 'No Input'], ['{', 'Parse Error'], [JSON.stringify({ Issues: [issue()] }), 'Fail']]) {
    const { html, summary } = build(raw);
    assert.equal(summary.overallPass, false, label);
    assert.equal(summary.label, label);
    assert.match(html, /card-value status-fail/);
    assert.doesNotMatch(html, /card-value status-pass/);
  }
});

test('empty, non-object, or malformed-Issues documents are parse errors, not clean runs', () => {
  for (const raw of ['', '   ', '{', 'null', '[]', '0', '"report"', 'true', '{"Issues":{}}', '{"Issues":"none"}']) {
    const parsed = parseLintReport(raw);
    assert.equal(parsed.parseFailed, true, raw);
    assert.deepEqual(parsed.issues, [], raw);
    const { html, summary } = build(raw);
    assert.equal(summary.overallPass, false, raw);
    assert.equal(summary.label, 'Parse Error', raw);
    assert.doesNotMatch(html, /card-value status-pass/, raw);
  }
});

test('valid clean output passes, including a report without Issues or with the legacy null list', () => {
  for (const raw of ['{}', '{"Issues":[]}', '{"Issues":null}']) {
    const { html, summary } = build(raw);
    assert.equal(summary.overallPass, true, raw);
    assert.equal(summary.label, 'Pass');
    assert.match(html, /No findings — all golangci-lint checks passed\./);
    assert.match(html, /No issues found — all linters passed\./);
  }
});

test('counts severities case-insensitively and groups issues by linter and file', () => {
  const raw = JSON.stringify({ Issues: [
    issue(),
    issue({ Severity: 'WARNING', Pos: { Filename: 'internal/b.go', Line: 1, Column: 1 } }),
    issue({ FromLinter: undefined, Severity: undefined, Pos: undefined }),
  ] });
  const { html, summary } = build(raw);
  assert.deepEqual(
    [summary.errorCount, summary.warningCount, summary.otherCount, summary.filesWithIssues],
    [1, 1, 1, 2],
  );
  assert.deepEqual(summary.byLinter, { gosec: 2, unknown: 1 });
  assert.match(html, /1 errors, 1 warnings, 1 other/);
  assert.match(html, /3 total issues across 2 files/);
  assert.ok(html.indexOf('<code>gosec</code>') < html.indexOf('<code>unknown</code>'), 'Most frequent linter first');
  assert.match(html, /<td class="cell-loc">0:0<\/td>/, 'Missing positions render as 0:0');
});

test('escapes lint-controlled text and environment metadata', () => {
  const raw = JSON.stringify({ Issues: [issue({
    FromLinter: '<lint>', Text: '<img src=x onerror=alert(1)>', Pos: { Filename: '"><script>.go', Line: 1, Column: 1 },
  })] });
  const { html } = build(raw, { REPORT_TITLE: '<b>Title</b>', GO_VERSION: '<go>', GOLANGCI_LINT_VERSION: '<v>' });
  for (const unsafe of ['<img src=x', '<script>', '<lint>', '<b>Title</b>', '<go>', '<v>']) {
    assert.ok(!html.includes(unsafe), unsafe);
  }
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<title>&lt;b&gt;Title&lt;\/b&gt; — Quality Report<\/title>/);
});

test('generates quality-report/index.html from the module working directory', (t) => {
  const cwd = temporaryDirectory(t, 'go-quality-report-');
  writeFileSync(join(cwd, 'golangci-lint-report.json'), JSON.stringify({ Issues: [issue()] }));
  t.mock.method(console, 'log', () => {});
  const result = generateGoQualityReport(cwd, { REPORT_TITLE: 'Go Simple Service' });
  assert.equal(result.outFile, join(cwd, 'quality-report', 'index.html'));
  assert.equal(result.totalIssues, 1);
  assert.match(readFileSync(result.outFile, 'utf8'), /Go Simple Service — Quality Report/);

  writeFileSync(join(cwd, 'golangci-lint-report.json'), '{');
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(generateGoQualityReport(cwd, {}).parseFailed, true);
  assert.match(warn.mock.calls[0].arguments[0], /could not parse golangci-lint-report\.json/);
});
