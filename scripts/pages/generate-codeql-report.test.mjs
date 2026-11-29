import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { temporaryDirectory } from '../test-helpers.mjs';
import {
  buildCodeqlReport, generateCodeqlReport, orderLanguages, parseBuildWarnings, parseSarif, readSarifInputs,
} from './generate-codeql-report.mjs';

const result = (ruleId, level, uri, startLine, text = 'message') => ({
  ruleId, level, message: { text },
  locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine, startColumn: 1 } } }],
});
const sarifDoc = (results = [], rules = []) => ({ runs: [{ tool: { driver: { rules } }, results }] });
const inputs = (entries, extra = {}) => ({ entries, inputMissing: false, parseFailCount: 0, warnings: [], ...extra });
const entry = (language, results, rules) => ({ language, file: `${language}.sarif`, sarif: sarifDoc(results, rules) });
const build = (sarif, options = {}) => buildCodeqlReport({ sarif, timestamp: 'TS', ...options });
const noBuildWarnings = { modulesChecked: 0, modulesFailed: 0, warnings: [] };

function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
}

test('only fully parsed, finding-free input with clean checkstyle passes', () => {
  const clean = inputs([entry('go', [])]);
  assert.equal(build(clean).summary.overallPass, true);
  assert.equal(build(clean).summary.label, 'Pass');

  const failures = [
    ['No Input', build(inputs([], { inputMissing: true }))],
    ['Parse Error', build(inputs([], { parseFailCount: 1 }))],
    ['Partial Parse Error', build(inputs([entry('go', [])], { parseFailCount: 2 }))],
    ['Findings', build(inputs([entry('go', [result('go/x', 'error', 'a.go', 1)])], { parseFailCount: 1 }))],
    ['Build Warning Parse Error', build(clean, { buildWarningsParseFailed: true })],
    ['Findings + Build Warning Parse Error',
      build(inputs([entry('go', [result('go/x', 'note', 'a.go', 1)])]), { buildWarningsParseFailed: true })],
    ['Build Warnings', build(clean, { buildWarnings: { modulesChecked: 4, modulesFailed: 1, warnings: [] } })],
    ['Build Warnings', build(clean, { buildWarnings: { modulesChecked: 1, modulesFailed: 0, warnings: ['orphan'] } })],
    ['Findings + Build Warnings', build(inputs([entry('go', [result('go/x', 'warning', 'a.go', 1)])]),
      { buildWarnings: { modulesChecked: 2, modulesFailed: 1, warnings: ['x'] } })],
    ['Findings', build(inputs([entry('go', [result('go/x', 'note', 'a.go', 1)])]))],
  ];
  for (const [label, { html, summary }] of failures) {
    assert.equal(summary.overallPass, false, label);
    assert.equal(summary.label, label);
    assert.doesNotMatch(html, /card-value status-pass/, label);
  }
  assert.match(failures[2][1].summary.detail, /^2 SARIF files could not be parsed/);
  assert.match(failures[6][1].summary.detail, /^1 of 4 Java modules failed checkstyle validation\.$/);
  assert.match(failures[6][1].html, /No per-module details were provided/);
});

test('reads per-language SARIF directories and keeps valid results when one file is corrupt', (t) => {
  const root = temporaryDirectory(t, 'codeql-report-');
  assert.equal(readSarifInputs(root).inputMissing, true);
  mkdirSync(join(root, '.codeql-sarif'));
  writeFileSync(join(root, '.codeql-sarif', 'stray.sarif'), '{}');
  assert.equal(readSarifInputs(root).inputMissing, true, 'Files outside language directories are not input');

  writeFiles(root, {
    '.codeql-sarif/codeql-sarif-python/a.sarif': JSON.stringify(sarifDoc([result('py/x', 'error', 'a.py', 1)])),
    '.codeql-sarif/codeql-sarif-python/b.sarif': '{not json',
    '.codeql-sarif/codeql-sarif-python/notes.txt': 'ignored',
  });
  const sarif = readSarifInputs(root);
  assert.equal(sarif.inputMissing, false);
  assert.equal(sarif.parseFailCount, 1);
  assert.deepEqual(sarif.entries.map(({ language, file }) => [language, file]), [['python', 'a.sarif']]);
  assert.match(sarif.warnings.at(-1), /could not parse .*b\.sarif/);
});

test('SARIF documents without a runs array are parse failures, never clean languages', (t) => {
  for (const raw of ['', 'null', '[]', '{}', '{"runs":null}', '{"runs":{}}', '"sarif"']) {
    assert.throws(() => parseSarif(raw), undefined, raw);
  }
  assert.deepEqual(parseSarif('{"runs":[]}'), { runs: [] });

  const root = temporaryDirectory(t, 'codeql-report-');
  writeFiles(root, {
    '.codeql-sarif/codeql-sarif-go/null.sarif': 'null',
    '.codeql-sarif/codeql-sarif-python/empty.sarif': '{}',
  });
  const sarif = readSarifInputs(root);
  assert.equal(sarif.parseFailCount, 2);
  assert.deepEqual(sarif.entries, []);
  const { summary } = build(sarif);
  assert.equal(summary.overallPass, false);
  assert.equal(summary.label, 'Parse Error');
});

test('normalizes build-warning counts from inconsistent producers', () => {
  assert.deepEqual(parseBuildWarnings('{"modulesChecked":5,"modulesFailed":2,"warnings":["a"]}'),
    { modulesChecked: 5, modulesFailed: 2, warnings: ['a'] });
  assert.deepEqual(parseBuildWarnings('{"modulesFailed":"3"}'), { modulesChecked: 3, modulesFailed: 3, warnings: [] });
  assert.deepEqual(parseBuildWarnings('{"warnings":["a","b"],"modulesFailed":"x"}'),
    { modulesChecked: 2, modulesFailed: 0, warnings: ['a', 'b'] });
  assert.deepEqual(parseBuildWarnings('{"warnings":"not-a-list"}'), { modulesChecked: 0, modulesFailed: 0, warnings: [] });
  assert.throws(() => parseBuildWarnings('nope'), SyntaxError);
});

test('orders languages and findings for review, and counts findings by level, rule and file', () => {
  const sarif = inputs([
    entry('rust', [result(undefined, undefined, 'z.rs', 1)]),
    entry('python', [result('py/x', 'note', 'b.py', 3), result('py/x', 'error', 'b.py', 9)],
      [{ id: 'py/x', shortDescription: { text: 'Short' } }, { id: 'py/x', shortDescription: { text: 'Ignored duplicate' } }]),
    entry('java-kotlin', [result('java/y', 'recommendation', 'a.java', 2), result('java/z', 'error', 'a.java', 1)],
      [{ id: 'java/z', fullDescription: { text: 'Full only' } }]),
  ]);
  assert.deepEqual(orderLanguages([...sarif.entries, entry('c', []), entry('go', [])]),
    ['java-kotlin', 'go', 'python', 'c', 'rust']);
  const { html, summary } = build(sarif);
  assert.deepEqual(summary.analyzedLanguages, ['java-kotlin', 'python', 'rust']);
  assert.deepEqual([summary.errorCount, summary.warningCount, summary.noteCount, summary.otherCount], [2, 1, 1, 1]);
  assert.deepEqual(summary.byRule, { unknown: 1, 'py/x': 2, 'java/y': 1, 'java/z': 1 });
  assert.equal(summary.filesWithFindings, 3);
  assert.match(html, /2 errors, 1 warnings, 1 notes, 1 other/);
  assert.match(html, /<td><code>py\/x<\/code><\/td><td>Short<\/td><td>2<\/td>/);
  assert.match(html, /<td><code>java\/z<\/code><\/td><td>Full only<\/td>/);

  const rows = [...html.matchAll(/<td class="cell-file" title="([^"]*)">[^<]*<\/td><td class="cell-loc">(\d+)/g)]
    .map(([, file, line]) => `${file}:${line}`);
  assert.deepEqual(rows, ['a.java:1', 'b.py:9', 'z.rs:1', 'b.py:3', 'a.java:2'],
    'Errors first, then warnings, notes, and other levels; each by file and line');
});

test('escapes SARIF, checkstyle and environment text in the hosted report', () => {
  const unsafe = '<img src=x onerror=alert(1)>';
  const sarif = inputs([entry(`lang${unsafe}`, [result(`rule${unsafe}`, 'error', `"${unsafe}`, 1, unsafe)],
    [{ id: `rule${unsafe}`, shortDescription: { text: unsafe } }])]);
  const { html } = build(sarif, {
    buildWarnings: { modulesChecked: 1, modulesFailed: 1, warnings: [unsafe] },
    env: { CODEQL_VERSION: unsafe, GITHUB_REPOSITORY: 'owner/repo' },
  });
  const bodyHtml = html.slice(html.indexOf('<body'));
  assert.ok(!bodyHtml.includes('<img'), 'No raw element from untrusted input');
  assert.ok(!bodyHtml.includes('title=""'), 'Attribute quotes are escaped');
  assert.match(bodyHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('generates codeql-quality-report/index.html from the repository root', (t) => {
  const root = temporaryDirectory(t, 'codeql-report-');
  writeFiles(root, { '.codeql-sarif/codeql-sarif-go/go.sarif': JSON.stringify(sarifDoc()) });
  const log = t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(generateCodeqlReport(root, {}).overallPass, true, 'A missing build-warnings artifact is not a failure');
  assert.match(log.mock.calls[0].arguments[0], /No build-warnings artifact found/);

  writeFiles(root, {
    '.codeql-build-warnings/codeql-build-warnings.json': JSON.stringify({ modulesChecked: 3, modulesFailed: 1, warnings: ['tomcat'] }),
  });
  const generated = generateCodeqlReport(root, { CODEQL_VERSION: '2.99.0' });
  assert.equal(generated.outFile, join(root, 'codeql-quality-report', 'index.html'));
  assert.equal(generated.label, 'Build Warnings');
  const html = readFileSync(generated.outFile, 'utf8');
  assert.match(html, /CodeQL 2\.99\.0/);
  assert.match(html, /<li>tomcat<\/li>/);
  assert.equal(warn.mock.callCount(), 0);
  assert.match(log.mock.calls.at(-1).arguments[0], /0 total findings across 1 language\)/);

  writeFiles(root, { '.codeql-build-warnings/codeql-build-warnings.json': '{"modulesFailed":2}' });
  generateCodeqlReport(root, {});
  assert.match(warn.mock.calls.at(-1).arguments[0], /modulesFailed=2 but warnings array is empty/);
  writeFiles(root, { '.codeql-build-warnings/codeql-build-warnings.json': '{"modulesFailed":0,"warnings":["a"]}' });
  generateCodeqlReport(root, {});
  assert.match(warn.mock.calls.at(-1).arguments[0], /modulesFailed=0 — inconsistent/);
  writeFiles(root, { '.codeql-build-warnings/codeql-build-warnings.json': '{' });
  assert.equal(generateCodeqlReport(root, {}).buildWarningsParseFailed, true);
  assert.match(warn.mock.calls.at(-1).arguments[0], /could not parse .*codeql-build-warnings\.json/);
});

test('a run without build warnings treats checkstyle as clean', () => {
  assert.equal(build(inputs([entry('go', [])]), { buildWarnings: noBuildWarnings }).summary.hasBuildWarnings, false);
});
