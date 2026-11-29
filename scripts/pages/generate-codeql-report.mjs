#!/usr/bin/env node
// scripts/pages/generate-codeql-report.mjs
//
// Generates a self-contained HTML quality report from CodeQL SARIF output
// across all analyzed languages (java-kotlin, python, go, javascript-typescript).
//
// Designed to be run as part of the CodeQL GitHub Actions workflow, producing
// a hosted report published to GitHub Pages under /quality/codeql/.
//
// Usage (from repository root):
//   node scripts/pages/generate-codeql-report.mjs
//
// Expected input directory:
//   .codeql-sarif/              – directory containing per-language subdirectories
//     codeql-sarif-java-kotlin/ – contains *.sarif files
//     codeql-sarif-python/      – contains *.sarif files
//     ...
//
// Output:
//   codeql-quality-report/index.html
//
// Environment variables (optional, auto-detected in GitHub Actions):
//   GITHUB_SHA, GITHUB_RUN_ID, GITHUB_REPOSITORY, CODEQL_VERSION

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  esc, statusIcon,
  buildMetaParts, renderMeta, htmlPage, writeReport,
} from './report-helpers.mjs';

const errorMessage = (err) => (err instanceof Error ? err.message : String(err));
const plural = (count) => (count === 1 ? '' : 's');

// ---------------------------------------------------------------------------
// 1. Inputs
// ---------------------------------------------------------------------------

/** Parses one SARIF log; anything without a `runs` array cannot prove a clean analysis. */
export function parseSarif(raw) {
  const sarif = JSON.parse(raw);
  if (sarif === null || typeof sarif !== 'object' || Array.isArray(sarif) || !Array.isArray(sarif.runs)) {
    throw new TypeError('expected a SARIF object with a runs array');
  }
  return sarif;
}

function sarifSubdirectories(sarifInputDir) {
  return readdirSync(sarifInputDir).filter((d) => {
    const full = join(sarifInputDir, d);
    return existsSync(full) && statSync(full).isDirectory();
  });
}

/**
 * Discovers and parses `.codeql-sarif/<codeql-sarif-language>/*.sarif`.
 *
 * @param {string} rootDir repository root containing `.codeql-sarif/`
 * @returns {{entries: Array<{language: string, sarif: object, file: string}>, inputMissing: boolean,
 *   parseFailCount: number, warnings: string[]}}
 */
export function readSarifInputs(rootDir) {
  const sarifInputDir = resolve(rootDir, '.codeql-sarif');
  const result = { entries: [], inputMissing: false, parseFailCount: 0, warnings: [] };
  if (!existsSync(sarifInputDir)) {
    result.inputMissing = true;
    result.warnings.push('.codeql-sarif/ directory not found; report will show as no input.');
    return result;
  }
  const subdirs = sarifSubdirectories(sarifInputDir);
  if (subdirs.length === 0) {
    result.inputMissing = true;
    result.warnings.push('no SARIF subdirectories found in .codeql-sarif/; report will show as no input.');
  }
  for (const subdir of subdirs) {
    const language = subdir.replace(/^codeql-sarif-/, '');
    const dirPath = join(sarifInputDir, subdir);
    for (const file of readdirSync(dirPath).filter((f) => f.endsWith('.sarif'))) {
      const filePath = join(dirPath, file);
      try {
        result.entries.push({ language, sarif: parseSarif(readFileSync(filePath, 'utf-8')), file });
      } catch (err) {
        result.parseFailCount++;
        result.warnings.push(`could not parse ${filePath}: ${errorMessage(err)}`);
      }
    }
  }
  return result;
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Normalizes the checkstyle build-warnings JSON written by the CodeQL workflow.
 *
 * @param {string} raw file contents
 * @returns {{modulesChecked: number, modulesFailed: number, warnings: string[]}}
 */
export function parseBuildWarnings(raw) {
  const parsed = JSON.parse(raw);
  const warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
  const rawFailed = Number(parsed.modulesFailed);
  return {
    modulesChecked: finiteOr(Number(parsed.modulesChecked), finiteOr(rawFailed, warnings.length)),
    modulesFailed: finiteOr(rawFailed, 0),
    warnings,
  };
}

function readBuildWarnings(rootDir) {
  const file = join(resolve(rootDir, '.codeql-build-warnings'), 'codeql-build-warnings.json');
  const empty = { modulesChecked: 0, modulesFailed: 0, warnings: [] };
  if (!existsSync(file)) {
    console.log('No build-warnings artifact found; checkstyle results will not be shown.');
    return { buildWarnings: empty, buildWarningsParseFailed: false };
  }
  try {
    const buildWarnings = parseBuildWarnings(readFileSync(file, 'utf-8'));
    if (buildWarnings.warnings.length > 0) {
      console.log(`Build warnings loaded: ${buildWarnings.warnings.length} warning(s) from ${file}`);
    }
    return { buildWarnings, buildWarningsParseFailed: false };
  } catch (err) {
    console.warn(`Warning: could not parse ${file}: ${errorMessage(err)}`);
    return { buildWarnings: empty, buildWarningsParseFailed: true };
  }
}

function warnOnInconsistentBuildWarnings({ modulesFailed, warnings }) {
  if (modulesFailed > 0 && warnings.length === 0) {
    console.warn(
      `Warning: modulesFailed=${modulesFailed} but warnings array is empty — ` +
      'the JSON producer may have omitted failure details.',
    );
  } else if (modulesFailed === 0 && warnings.length > 0) {
    console.warn(
      `Warning: warnings array has ${warnings.length} entries but modulesFailed=0 — ` +
      'inconsistent build-warnings JSON.',
    );
  }
}

// ---------------------------------------------------------------------------
// 2. Findings and summaries
// ---------------------------------------------------------------------------

function collectRules(run, rulesMap) {
  for (const rule of run.tool?.driver?.rules || []) {
    if (rulesMap.has(rule.id)) continue;
    rulesMap.set(rule.id, {
      id: rule.id,
      shortDescription: rule.shortDescription?.text || '',
      fullDescription: rule.fullDescription?.text || '',
      severity: rule.defaultConfiguration?.level || 'warning',
      tags: rule.properties?.tags || [],
    });
  }
}

function toFinding(result, language) {
  const loc = result.locations?.[0]?.physicalLocation || {};
  return {
    ruleId: result.ruleId || 'unknown',
    level: result.level || 'warning',
    message: result.message?.text || '',
    file: loc.artifactLocation?.uri || '',
    startLine: loc.region?.startLine || 0,
    startColumn: loc.region?.startColumn || 0,
    language,
  };
}

/** Extracts findings and first-seen rule metadata from all SARIF runs. */
export function extractFindings(entries) {
  const findings = [];
  const rulesMap = new Map();
  for (const entry of entries) {
    for (const run of entry.sarif.runs || []) {
      collectRules(run, rulesMap);
      for (const result of run.results || []) findings.push(toFinding(result, entry.language));
    }
  }
  return { findings, rulesMap };
}

const languageDisplayOrder = ['java-kotlin', 'go', 'python', 'javascript-typescript'];

function languageRank(language) {
  const index = languageDisplayOrder.indexOf(language);
  return index === -1 ? Infinity : index;
}

/** Orders analyzed languages by the fixed display order, then alphabetically. */
export function orderLanguages(entries) {
  return [...new Set(entries.map((e) => e.language))]
    .sort((a, b) => languageRank(a) - languageRank(b) || a.localeCompare(b));
}

function countBy(items, key) {
  const counts = {};
  for (const item of items) counts[item[key]] = (counts[item[key]] || 0) + 1;
  return counts;
}

function moduleFailureText({ modulesFailed, modulesChecked }) {
  return `${modulesFailed} of ${modulesChecked} Java module${plural(modulesChecked)} `;
}

function overallStatus(state) {
  const { inputMissing, parseFailCount, entryCount, totalFindings, buildWarningsParseFailed, hasBuildWarnings } = state;
  if (inputMissing) return { label: 'No Input', detail: 'No SARIF files were found — CodeQL results are unknown.' };
  if (parseFailCount > 0 && entryCount === 0) {
    return { label: 'Parse Error', detail: 'SARIF files could not be parsed — CodeQL results are unknown.' };
  }
  if (parseFailCount > 0) {
    return {
      label: totalFindings > 0 ? 'Findings' : 'Partial Parse Error',
      detail: `${parseFailCount} SARIF file${plural(parseFailCount)} could not be parsed — results may be incomplete.`,
    };
  }
  if (buildWarningsParseFailed) {
    return {
      label: totalFindings > 0 ? 'Findings + Build Warning Parse Error' : 'Build Warning Parse Error',
      detail: 'The build-warnings file (codeql-build-warnings.json) could not be parsed — checkstyle results are unknown.',
    };
  }
  if (totalFindings > 0 && hasBuildWarnings) {
    return {
      label: 'Findings + Build Warnings',
      detail: `${moduleFailureText(state.buildWarnings)}failed checkstyle; CodeQL also reported findings.`,
    };
  }
  if (totalFindings > 0) return { label: 'Findings', detail: '' };
  if (hasBuildWarnings) {
    return { label: 'Build Warnings', detail: `${moduleFailureText(state.buildWarnings)}failed checkstyle validation.` };
  }
  return { label: 'Pass', detail: '' };
}

/**
 * Computes counts and the pass/fail decision.
 *
 * A clean pass requires valid input, zero findings, no parse errors, no build
 * warnings (e.g. checkstyle violations), AND no build-warnings parse failure
 * (a malformed JSON means the result cannot be trusted). Partially parsed SARIF
 * still surfaces its findings while the parse failure keeps the report failed.
 */
export function summarizeCodeql({ sarif, buildWarnings, buildWarningsParseFailed }) {
  const { findings, rulesMap } = extractFindings(sarif.entries);
  const level = (name) => findings.filter((f) => f.level === name).length;
  const totalFindings = findings.length;
  const errorCount = level('error');
  const warningCount = level('warning');
  const noteCount = level('note');
  const hasBuildWarnings = buildWarnings.warnings.length > 0 || buildWarnings.modulesFailed > 0;
  const hasValidData = !sarif.inputMissing && sarif.entries.length > 0;
  const state = {
    inputMissing: sarif.inputMissing,
    parseFailCount: sarif.parseFailCount,
    entryCount: sarif.entries.length,
    totalFindings,
    buildWarnings,
    buildWarningsParseFailed,
    hasBuildWarnings,
  };
  return {
    ...state,
    findings,
    rulesMap,
    errorCount,
    warningCount,
    noteCount,
    otherCount: totalFindings - errorCount - warningCount - noteCount,
    overallPass: hasValidData && sarif.parseFailCount === 0 && !buildWarningsParseFailed
      && totalFindings === 0 && !hasBuildWarnings,
    byLanguage: countBy(findings, 'language'),
    byRule: countBy(findings, 'ruleId'),
    analyzedLanguages: orderLanguages(sarif.entries),
    filesWithFindings: new Set(findings.map((f) => f.file).filter(Boolean)).size,
    ...overallStatus(state),
  };
}

// ---------------------------------------------------------------------------
// 3. HTML sections
// ---------------------------------------------------------------------------

function levelBadge(level) {
  const l = (level || '').toLowerCase();
  if (l === 'error') return '<span class="badge badge-error">error</span>';
  if (l === 'warning') return '<span class="badge badge-warn">warning</span>';
  if (l === 'note') return '<span class="badge badge-note">note</span>';
  return '<span class="badge">info</span>';
}

const languageColors = {
  'java-kotlin': '#ED8B00',
  python: '#3776AB',
  go: '#00ADD8',
  'javascript-typescript': '#F7DF1E',
};

function langBadge(lang) {
  const color = languageColors[lang] || '#6e7781';
  const textColor = color === '#F7DF1E' ? '#1a1a2e' : '#fff';
  return `<span class="badge" style="background:${color};color:${textColor}">${esc(lang)}</span>`;
}

const levelOrder = { error: 0, warning: 1, note: 2 };

function compareFindings(a, b) {
  const la = levelOrder[a.level] ?? 3;
  const lb = levelOrder[b.level] ?? 3;
  if (la !== lb) return la - lb;
  return a.file.localeCompare(b.file) || a.startLine - b.startLine;
}

function findingRow(f) {
  return '<tr>'
    + `<td class="cell-file" title="${esc(f.file)}">${esc(f.file)}</td>`
    + `<td class="cell-loc">${f.startLine}:${f.startColumn}</td>`
    + `<td>${levelBadge(f.level)}</td>`
    + `<td>${langBadge(f.language)}</td>`
    + `<td class="cell-rule">${esc(f.ruleId)}</td>`
    + `<td>${esc(f.message)}</td>`
    + '</tr>\n';
}

function partialParseText(count) {
  return `${count} file${plural(count)} could not be parsed — results may be incomplete.`;
}

function emptyResultText(s, { missing, unparsed, partial, clean }) {
  if (s.inputMissing) return missing;
  if (s.parseFailCount > 0 && s.entryCount === 0) return unparsed;
  if (s.parseFailCount > 0) return `${partial}${partialParseText(s.parseFailCount)}`;
  return clean;
}

function ruleBreakdown(s) {
  const sorted = Object.entries(s.byRule).sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) {
    return `<p class="muted">${emptyResultText(s, {
      missing: 'No SARIF files found — CodeQL output is unavailable.',
      unparsed: 'SARIF files could not be parsed.',
      partial: 'No findings from successfully parsed files, but ',
      clean: 'No findings — all CodeQL checks passed.',
    })}</p>`;
  }
  const rows = sorted.map(([ruleId, count]) => {
    const rule = s.rulesMap.get(ruleId);
    const desc = rule ? esc(rule.shortDescription || rule.fullDescription || '') : '';
    return `<tr><td><code>${esc(ruleId)}</code></td><td>${desc}</td><td>${count}</td></tr>`;
  }).join('');
  return `<table><thead><tr><th>Rule</th><th>Description</th><th>Findings</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function languageBreakdown(s) {
  if (s.analyzedLanguages.length === 0) return '<p class="muted">No languages analyzed.</p>';
  const rows = s.analyzedLanguages
    .map((lang) => `<tr><td>${langBadge(lang)}</td><td>${s.byLanguage[lang] || 0}</td></tr>`).join('');
  return `<table><thead><tr><th>Language</th><th>Findings</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function buildWarningsSection(s) {
  if (s.buildWarningsParseFailed) {
    return '<div class="warnings-box warnings-box-error">'
      + '<h2>❌ Build Warning Parse Error</h2>'
      + '<p>The build-warnings file (<code>codeql-build-warnings.json</code>) was found but could not be '
      + 'parsed. Checkstyle results are unknown &mdash; treat this as a failure until the file is fixed.</p>'
      + '</div>';
  }
  if (!s.hasBuildWarnings) return '';
  const { modulesChecked, modulesFailed, warnings } = s.buildWarnings;
  const items = warnings.map((w) => `<li>${esc(w)}</li>`).join('\n        ');
  const listHtml = items ? `<ul>${items}</ul>` : '<p class="muted">No per-module details were provided by the build step.</p>';
  return '<div class="warnings-box">'
    + '<h2>⚠️ Build Warnings</h2>'
    + `<p><strong>${modulesFailed}</strong> of <strong>${modulesChecked}</strong> Java module${plural(modulesChecked)} failed checkstyle validation.</p>`
    + listHtml
    + '</div>';
}

function findingsSection(s) {
  if (s.findings.length > 0) {
    return '<div style="overflow-x:auto">'
      + '<table>'
      + '<thead><tr><th>File</th><th>Location</th><th>Level</th><th>Language</th><th>Rule</th><th>Message</th></tr></thead>'
      + `<tbody>${[...s.findings].sort(compareFindings).map(findingRow).join('')}</tbody>`
      + '</table></div>';
  }
  return `<p class="empty-state">${emptyResultText(s, {
    missing: 'No findings available — no SARIF files were found.',
    unparsed: 'No findings available — SARIF files could not be parsed.',
    partial: 'No findings from successfully parsed files, but ',
    clean: 'No findings — all CodeQL checks passed across all languages. \u{1F389}',
  })}</p>`;
}

function metadata(env, analyzedLanguages, timestamp) {
  const extras = [env.CODEQL_VERSION ? `CodeQL ${esc(env.CODEQL_VERSION)}` : 'CodeQL'];
  if (analyzedLanguages.length > 0) extras.push(`Languages: ${esc(analyzedLanguages.join(', '))}`);
  return buildMetaParts({
    repo: env.GITHUB_REPOSITORY || '',
    commitSha: env.GITHUB_SHA || 'local',
    runId: env.GITHUB_RUN_ID || '',
    timestamp,
    extras,
  });
}

const extraCSS = [
  '    .warnings-box {',
  '      background: color-mix(in srgb, var(--warn) 10%, var(--bg));',
  '      border: 1px solid var(--warn); border-radius: 0.5rem;',
  '      padding: 0.75rem 1.25rem; margin-bottom: 1.5rem;',
  '    }',
  '    .warnings-box h2 { border-bottom: none; margin-top: 0.5rem; }',
  '    .warnings-box ul { margin: 0.5rem 0 0.25rem; padding-left: 1.5rem; }',
  '    .warnings-box li { font-family: monospace; font-size: 0.9rem; margin-bottom: 0.25rem; }',
  '    .warnings-box-error { border-color: var(--error); }',
].join('\n');

/**
 * Builds the report HTML from already-read inputs without touching the filesystem.
 *
 * @param {{sarif: ReturnType<typeof readSarifInputs>,
 *   buildWarnings?: {modulesChecked: number, modulesFailed: number, warnings: string[]},
 *   buildWarningsParseFailed?: boolean, env?: Record<string, string|undefined>, timestamp?: string}} options
 */
export function buildCodeqlReport({
  sarif,
  buildWarnings = { modulesChecked: 0, modulesFailed: 0, warnings: [] },
  buildWarningsParseFailed = false,
  env = {},
  timestamp = new Date().toISOString(),
}) {
  const s = summarizeCodeql({ sarif, buildWarnings, buildWarningsParseFailed });
  const passClass = s.overallPass ? 'status-pass' : 'status-fail';
  const icon = statusIcon(s.overallPass);
  const other = s.otherCount > 0 ? `, ${s.otherCount} other` : '';
  const languages = s.analyzedLanguages;

  const body = [
    '  <h1>CodeQL — Security & Quality Report</h1>',
    '  <p class="subtitle">',
    '    Automated security vulnerability detection and code quality analysis powered by',
    '    <a href="https://codeql.github.com/">GitHub CodeQL</a> — semantic code analysis',
    '    engine covering CWE patterns, injection flaws, data-flow vulnerabilities, and more.',
    '  </p>',
    '',
    '  <div class="summary-grid">',
    '    <div class="card">',
    '      <div class="card-title">Overall</div>',
    `      <div class="card-value ${passClass}">${icon} ${s.label}</div>`,
    `      <div class="card-detail">${s.detail}</div>`,
    '    </div>',
    '    <div class="card">',
    '      <div class="card-title">Findings</div>',
    `      <div class="card-value ${passClass}">${icon} ${s.errorCount} errors, ${s.warningCount} warnings, ${s.noteCount} notes${other}</div>`,
    `      <div class="card-detail">${s.totalFindings} total across ${s.filesWithFindings} file${plural(s.filesWithFindings)}</div>`,
    '    </div>',
    '    <div class="card">',
    '      <div class="card-title">Languages</div>',
    `      <div class="card-value">${languages.length}</div>`,
    `      <div class="card-detail">${languages.length > 0 ? esc(languages.join(', ')) : 'none'}</div>`,
    '    </div>',
    '    <div class="card">',
    '      <div class="card-title">Rules Triggered</div>',
    `      <div class="card-value">${Object.keys(s.byRule).length}</div>`,
    '      <div class="card-detail">unique CodeQL rules with findings</div>',
    '    </div>',
    '  </div>',
    '',
    `  ${buildWarningsSection(s)}`,
    '',
    '  <h2>Language Breakdown</h2>',
    `  ${languageBreakdown(s)}`,
    '',
    '  <h2>Rule Breakdown</h2>',
    `  ${ruleBreakdown(s)}`,
    '',
    '  <h2>All Findings</h2>',
    `  ${findingsSection(s)}`,
    '',
    `  ${renderMeta(metadata(env, languages, timestamp))}`,
  ].join('\n');

  return { html: htmlPage({ title: 'CodeQL — Security & Quality Report', extraCSS, body }), summary: s };
}

/** Reads CodeQL inputs under `rootDir` and writes `codeql-quality-report/index.html`. */
export function generateCodeqlReport(rootDir = process.cwd(), env = process.env) {
  const sarif = readSarifInputs(rootDir);
  for (const warning of sarif.warnings) console.warn(`Warning: ${warning}`);
  const { buildWarnings, buildWarningsParseFailed } = readBuildWarnings(rootDir);
  warnOnInconsistentBuildWarnings(buildWarnings);
  const { html, summary } = buildCodeqlReport({ sarif, buildWarnings, buildWarningsParseFailed, env });
  const outFile = writeReport(resolve(rootDir, 'codeql-quality-report'), html);
  const languageCount = summary.analyzedLanguages.length;
  console.log(
    `CodeQL quality report generated: ${outFile}  (${summary.totalFindings} total finding${plural(summary.totalFindings)} across ${languageCount} language${plural(languageCount)})`,
  );
  return { outFile, ...summary };
}

const entryPoint = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPoint && fileURLToPath(import.meta.url) === entryPoint) {
  generateCodeqlReport();
}
