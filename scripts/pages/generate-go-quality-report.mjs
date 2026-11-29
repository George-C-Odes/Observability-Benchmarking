#!/usr/bin/env node
// scripts/pages/generate-go-quality-report.mjs
//
// Generates a self-contained HTML quality report for a Go service module
// from golangci-lint JSON output.
//
// Designed as the free alternative to Qodana-Go for CI quality reporting.
//
// Usage (from a Go module working directory):
//   node ../../../scripts/pages/generate-go-quality-report.mjs
//
// Expected input files (in cwd):
//   golangci-lint-report.json  – golangci-lint output (--out-format=json)
//
// Output:
//   quality-report/index.html
//
// Environment variables (optional, auto-detected in GitHub Actions):
//   GITHUB_SHA, GITHUB_RUN_ID, GITHUB_REPOSITORY,
//   GOLANGCI_LINT_VERSION, GO_VERSION,
//   REPORT_TITLE  – heading for the report (default: "Go Enhanced Service")

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  esc, statusIcon, shortPath, readOptionalFile,
  buildMetaParts, renderMeta, htmlPage, writeReport,
} from './report-helpers.mjs';

const INPUT_FILE = 'golangci-lint-report.json';

function lintIssues(report) {
  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    throw new TypeError('expected a JSON object');
  }
  // Older golangci-lint releases print "Issues": null for a clean run.
  if (report.Issues === undefined || report.Issues === null) return [];
  if (!Array.isArray(report.Issues)) throw new TypeError('expected Issues to be an array');
  return report.Issues;
}

/**
 * Parses golangci-lint JSON. A missing, empty, corrupt or non-object report is
 * tracked so it cannot produce a false "Pass" on the hosted HTML page.
 *
 * @param {string|null} raw report text, or null when the file is absent
 */
export function parseLintReport(raw) {
  if (raw === null) return { issues: [], inputMissing: true, parseFailed: false };
  try {
    return { issues: lintIssues(JSON.parse(raw)), inputMissing: false, parseFailed: false };
  } catch (err) {
    return { issues: [], inputMissing: false, parseFailed: true, parseError: err.message };
  }
}

function severityOf(issue) {
  return (issue.Severity || '').toLowerCase();
}

function overallStatus({ inputMissing, parseFailed }, totalIssues) {
  if (inputMissing) return { label: 'No Input', detail: `${INPUT_FILE} was not found — results are unknown.` };
  if (parseFailed) return { label: 'Parse Error', detail: `${INPUT_FILE} could not be parsed — results are unknown.` };
  return { label: totalIssues > 0 ? 'Fail' : 'Pass', detail: '' };
}

/** Computes counts and the pass/fail decision for parsed lint input. */
export function summarizeIssues(input) {
  const { issues } = input;
  const totalIssues = issues.length;
  const errorCount = issues.filter((issue) => severityOf(issue) === 'error').length;
  const warningCount = issues.filter((issue) => severityOf(issue) === 'warning').length;
  const byLinter = {};
  for (const issue of issues) {
    const linter = issue.FromLinter || 'unknown';
    byLinter[linter] = (byLinter[linter] || 0) + 1;
  }
  return {
    totalIssues,
    errorCount,
    warningCount,
    otherCount: totalIssues - errorCount - warningCount,
    // A clean pass requires valid input AND zero issues.
    overallPass: !input.inputMissing && !input.parseFailed && totalIssues === 0,
    byLinter,
    filesWithIssues: new Set(issues.map((issue) => issue.Pos?.Filename).filter(Boolean)).size,
    ...overallStatus(input, totalIssues),
  };
}

function severityBadge(sev) {
  const s = (sev || '').toLowerCase();
  if (s === 'error') return '<span class="badge badge-error">error</span>';
  if (s === 'warning') return '<span class="badge badge-warn">warning</span>';
  return '<span class="badge">info</span>';
}

function emptyInputMessage({ inputMissing, parseFailed }, prefix, clean) {
  if (inputMissing) return `${prefix} — ${INPUT_FILE} was not found.`;
  if (parseFailed) return `${prefix} — ${INPUT_FILE} could not be parsed.`;
  return clean;
}

function linterBreakdown(input, byLinter) {
  const sorted = Object.entries(byLinter).sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) {
    return `<p class="muted">${emptyInputMessage(input, 'No linter output', 'No issues found — all linters passed.')}</p>`;
  }
  const rows = sorted.map(([linter, count]) => `<tr><td><code>${esc(linter)}</code></td><td>${count}</td></tr>`).join('');
  return `<table><thead><tr><th>Linter</th><th>Issues</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function findingsSection(cwd, input) {
  if (input.issues.length === 0) {
    return `<p class="empty-state">${emptyInputMessage(input, 'No findings available', 'No findings — all golangci-lint checks passed.')}</p>`;
  }
  const rows = input.issues.map((issue) => '<tr>'
    + `<td class="cell-file" title="${esc(issue.Pos?.Filename || '')}">${esc(shortPath(cwd, issue.Pos?.Filename || ''))}</td>`
    + `<td class="cell-loc">${issue.Pos?.Line || 0}:${issue.Pos?.Column || 0}</td>`
    + `<td>${severityBadge(issue.Severity)}</td>`
    + `<td class="cell-rule">${esc(issue.FromLinter || '—')}</td>`
    + `<td>${esc(issue.Text || '')}</td>`
    + '</tr>\n').join('');
  return '<div style="overflow-x:auto">'
    + '<table>'
    + '<thead><tr><th>File</th><th>Location</th><th>Severity</th><th>Linter</th><th>Message</th></tr></thead>'
    + `<tbody>${rows}</tbody>`
    + '</table></div>';
}

function metadata(env, timestamp) {
  const extras = [];
  if (env.GO_VERSION) extras.push(esc(env.GO_VERSION));
  if (env.GOLANGCI_LINT_VERSION) extras.push(`golangci-lint ${esc(env.GOLANGCI_LINT_VERSION)}`);
  return buildMetaParts({
    repo: env.GITHUB_REPOSITORY || '',
    commitSha: env.GITHUB_SHA || 'local',
    runId: env.GITHUB_RUN_ID || '',
    timestamp,
    extras,
  });
}

const plural = (count) => (count === 1 ? '' : 's');

/**
 * Builds the report HTML without touching the filesystem.
 *
 * @param {{cwd: string, lintRaw: string|null, env?: Record<string, string|undefined>, timestamp?: string}} options
 */
export function buildGoQualityReport({ cwd, lintRaw, env = {}, timestamp = new Date().toISOString() }) {
  const input = parseLintReport(lintRaw);
  const summary = summarizeIssues(input);
  const passClass = summary.overallPass ? 'status-pass' : 'status-fail';
  const icon = statusIcon(summary.overallPass);
  const reportTitle = env.REPORT_TITLE || 'Go Enhanced Service';
  const other = summary.otherCount > 0 ? `, ${summary.otherCount} other` : '';

  const body = [
    `  <h1>${esc(reportTitle)} — Quality Report</h1>`,
    '  <p class="subtitle">',
    '    Static analysis results from <code>golangci-lint</code> — a fast, parallel Go linter',
    '    aggregating dozens of analyzers including <code>govet</code>, <code>staticcheck</code>,',
    '    <code>errcheck</code>, <code>gosec</code>, <code>revive</code>, and more.',
    '  </p>',
    '',
    '  <div class="summary-grid">',
    '    <div class="card">',
    '      <div class="card-title">Overall</div>',
    `      <div class="card-value ${passClass}">${icon} ${summary.label}</div>`,
    `      <div class="card-detail">${summary.detail}</div>`,
    '    </div>',
    '    <div class="card">',
    '      <div class="card-title">golangci-lint</div>',
    `      <div class="card-value ${passClass}">${icon} ${summary.errorCount} errors, ${summary.warningCount} warnings${other}</div>`,
    `      <div class="card-detail">${summary.totalIssues} total issues across ${summary.filesWithIssues} file${plural(summary.filesWithIssues)}</div>`,
    '    </div>',
    '  </div>',
    '',
    '  <h2>Linter Breakdown</h2>',
    `  ${linterBreakdown(input, summary.byLinter)}`,
    '',
    '  <h2>All Findings</h2>',
    `  ${findingsSection(cwd, input)}`,
    '',
    `  ${renderMeta(metadata(env, timestamp))}`,
  ].join('\n');

  const html = htmlPage({ title: `${esc(reportTitle)} — Quality Report`, body });
  return { html, summary: { ...summary, inputMissing: input.inputMissing, parseFailed: input.parseFailed, parseError: input.parseError } };
}

/** Reads golangci-lint output from `cwd` and writes `quality-report/index.html`. */
export function generateGoQualityReport(cwd = process.cwd(), env = process.env) {
  const { html, summary } = buildGoQualityReport({ cwd, lintRaw: readOptionalFile(cwd, INPUT_FILE), env });
  if (summary.parseFailed) {
    console.warn(`Warning: could not parse ${INPUT_FILE}: ${summary.parseError}; report will show as failed.`);
  }
  const outFile = writeReport(resolve(cwd, 'quality-report'), html);
  console.log(
    `Quality report generated: ${outFile}  (${summary.totalIssues} total finding${plural(summary.totalIssues)})`,
  );
  return { outFile, ...summary };
}

const entryPoint = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPoint && fileURLToPath(import.meta.url) === entryPoint) {
  generateGoQualityReport();
}
