import regexp from 'eslint-plugin-regexp';
import sonarjs from 'eslint-plugin-sonarjs';
import { localPlugin } from './non-literal-regexp.mjs';

export default [
  {
    files: ['scripts/**/*.mjs'],
    ignores: ['scripts/**/*.test.mjs'],
    plugins: { regexp, local: localPlugin },
    linterOptions: { noInlineConfig: true },
    rules: {
      // The pinned SonarJS slow-regex rule reports exponential cases only.
      'regexp/no-super-linear-backtracking': 'error',
      // Mirrors Semgrep's detect-non-literal-regexp so the finding fails locally first.
      'local/no-parameter-regexp': 'error',
    },
  },
  {
    files: [
      'scripts/capture-check.mjs',
      'scripts/scanners/qodana-project.mjs',
      'scripts/scanners/semgrep-report.mjs',
      'scripts/quality/suppressions.mjs',
      'scripts/coverage/sonar-coverage.mjs',
      'scripts/ci/workflow-action-versions.mjs',
      'scripts/versions/python-lock-relay.mjs',
      'scripts/versions/sync-pmd-version.mjs',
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
    // Tests: any ordering comparison with an indexOf result, such as indexOf(a) < indexOf(b)
    // or indexOf(x) < 100, passes when a marker is missing (-1). Only presence and absence
    // checks against 0 or -1 (indexOf(x) >= 0, indexOf(x) > -1, indexOf(x) < 0) remain allowed.
    files: ['scripts/**/*.test.mjs'],
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'BinaryExpression[operator=/^[<>]=?$/]:not([left.value=0], [right.value=0], [left.operator="-"][left.argument.value=1], [right.operator="-"][right.argument.value=1]) > CallExpression[callee.property.name="indexOf"]',
        message: 'Compare positions with assertInOrder from scripts/test-helpers.mjs; a missing marker (-1) passes a raw comparison.',
      }],
    },
  },
];
