import regexp from 'eslint-plugin-regexp';
import sonarjs from 'eslint-plugin-sonarjs';
import { localPlugin } from './non-literal-regexp.mjs';

// Tests: an ordering comparison with a position search that returns -1 when nothing is
// found passes vacuously for a missing marker: indexOf(a) < indexOf(b), indexOf(x) < 100,
// even indexOf(x) <= 0. Only the four exact presence and absence checks stay allowed, in
// either operand order: >= 0 and > -1 (found), < 0 and <= -1 (not found).
const minusOne = (side) => `[${side}.operator="-"][${side}.argument.value=1]`;
const presenceChecks = [
  '[operator=">="][right.value=0]', `[operator=">"]${minusOne('right')}`,
  '[operator="<"][right.value=0]', `[operator="<="]${minusOne('right')}`,
  '[operator="<="][left.value=0]', `[operator="<"]${minusOne('left')}`,
  '[operator=">"][left.value=0]', `[operator=">="]${minusOne('left')}`,
];
const positionSearch = /^(indexOf|lastIndexOf|findIndex|findLastIndex)$/.source;
const orderingComparison = `BinaryExpression[operator=/^[<>]=?$/]:not(${presenceChecks.join(', ')})`;
// Dotted and bracketed calls (a.indexOf, a['indexOf']), plain or optional (a?.indexOf),
// compared directly or after a + or - offset (indexOf(x) + 1 < indexOf(y) + 1). An offset
// shifts the -1, so no presence check is exempt there. Positions held in variables or
// computed further are not linted; the scripts instructions name assertInOrder for those.
const positionCalls = ['name', 'value'].flatMap((key) => ['', 'ChainExpression > '].flatMap((chain) => {
  const call = `${chain}CallExpression[callee.property.${key}=/${positionSearch}/]`;
  return [`${orderingComparison} > ${call}`, `BinaryExpression[operator=/^[<>]=?$/] > BinaryExpression[operator=/^[-+]$/] > ${call}`];
}));

export default [
  {
    files: ['scripts/**/*.mjs'],
    ignores: ['scripts/**/*.test.mjs'],
    plugins: { regexp, sonarjs },
    linterOptions: { noInlineConfig: true },
    rules: {
      // The pinned SonarJS slow-regex rule reports exponential cases only.
      'regexp/no-super-linear-backtracking': 'error',
      // Sonar S4036: PATH must not choose the executable. Names held in variables are not followed.
      'sonarjs/no-os-command-from-path': 'error',
    },
  },
  {
    // Mirrors Semgrep's detect-non-literal-regexp so the finding fails locally first.
    // Semgrep scans tests too, so they are not exempt here.
    files: ['scripts/**/*.mjs'],
    plugins: { local: localPlugin },
    linterOptions: { noInlineConfig: true },
    rules: {
      'local/no-parameter-regexp': 'error',
    },
  },
  {
    files: [
      'scripts/capture-check.mjs',
      'scripts/scanners/qodana-project.mjs',
      'scripts/scanners/semgrep-report.mjs',
      'scripts/scanners/trivy-images.mjs',
      'scripts/quality/suppressions.mjs',
      'scripts/coverage/sonar-coverage.mjs',
      'scripts/benchmarks/environment.mjs',
      'scripts/benchmarks/evidence.mjs',
      'scripts/benchmarks/verify-run.mjs',
      'scripts/ci/workflow-action-versions.mjs',
      'scripts/ci/django-image-smoke.mjs',
      'scripts/versions/python-lock-relay.mjs',
      'scripts/versions/sync-pmd-version.mjs',
      'scripts/versions/sync-web-guidance-version.mjs',
      'scripts/pages/assemble-reports.mjs',
      'scripts/pages/github-reports.mjs',
      'scripts/pages/generate-nextjs-quality-report.mjs',
      'scripts/pages/generate-codeql-report.mjs',
      'scripts/pages/generate-go-quality-report.mjs',
      'scripts/agent-hooks/guard-generated.mjs',
    ],
    plugins: { sonarjs },
    rules: {
      'sonarjs/cognitive-complexity': ['error', 15],
      'no-control-regex': 'error',
      // S2871 requires type services in SonarJS. Enforce the explicit-comparator
      // contract syntactically here so the plain-JavaScript gate cannot skip it.
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression[arguments.length=0] > MemberExpression.callee[property.name=/^(sort|toSorted)$/], CallExpression[arguments.length=0] > MemberExpression.callee[property.value=/^(sort|toSorted)$/]',
        message: 'Provide an explicit comparator for sort/toSorted (Sonar S2871).',
      }],
    },
  },
  {
    // Ordering comparisons with position searches; see positionCalls above.
    files: ['scripts/**/*.test.mjs'],
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-syntax': ['error', {
        selector: positionCalls.join(', '),
        message: 'Compare positions with assertInOrder from scripts/test-helpers.mjs; a missing marker (-1) passes a raw comparison. Only >= 0, > -1, < 0 and <= -1 presence checks are allowed.',
      }],
    },
  },
];
