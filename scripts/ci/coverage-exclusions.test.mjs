import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';
import { inventory } from '../coverage/sonar-coverage.mjs';
import { sharedCoverageExclude } from '../../utils/nextjs-dash/vitest.config.shared.mts';

// Every coverage tool has its own exclusion list. sonar.coverage.exclusions is the reference.
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(new URL(path, new URL('../../', import.meta.url)), 'utf8').replaceAll('\r\n', '\n');
const sorted = (paths) => [...paths].sort((a, b) => a.localeCompare(b, 'en'));
const captures = (source, pattern) => [...source.matchAll(pattern)].map(([, value]) => value);

const [, sonarList] = /^sonar\.coverage\.exclusions=((?:.*\\\n)*.*)$/m.exec(read('sonar-project.properties'));
const exclusions = sonarList.replaceAll('\\\n', '').split(',').map((path) => path.trim());
const excludedBelow = (directory) => exclusions.filter((path) => path.startsWith(directory));
const codecov = parseYaml(read('codecov.yml'));

test('Codecov ignores the paths that Sonar excludes, and test sources', () => {
  // Sonar classifies these as tests instead.
  const testSources = ['utils/nextjs-dash/__tests__/**', 'services/python/**/tests/**'];
  assert.deepEqual(sorted(codecov.ignore), sorted([...exclusions, ...testSources]));
});

test('every excluded path exists', () => {
  assert.deepEqual(exclusions.filter((path) => globSync(path, { cwd: root }).length === 0), []);
});

test('JaCoCo excludes the same classes', () => {
  for (const { format, path } of Object.values(inventory)) {
    if (format !== 'java') continue;
    const sources = `${path}/src/main/java/`;
    const plugin = read(`${path}/pom.xml`).split('<plugin>').find((part) => part.includes('<artifactId>jacoco-maven-plugin</artifactId>'));
    assert.ok(plugin, `${path} configures JaCoCo`);
    const classes = captures(plugin, /<exclude>([^<]+)<\/exclude>/g);
    // The trailing wildcard covers nested classes.
    assert.deepEqual(sorted(classes), sorted(excludedBelow(sources).map((file) => file.slice(sources.length).replace(/\.java$/, '*'))), path);
  }
});

test('Vitest excludes the same dashboard files', () => {
  const dashboard = 'utils/nextjs-dash/';
  // Vitest never measures these, because its include patterns leave them out.
  const settings = ['next.config.ts', 'vitest.config*.mts'];
  const vitest = ['node', 'dom'].flatMap((environment) => {
    const [, list] = /\n {6}exclude: \[\n(.*?)\n {6}]/s.exec(read(`${dashboard}vitest.config.${environment}.mts`));
    const [shared, ...entries] = list.split('\n').map((line) => line.trim()).filter((line) => !line.startsWith('//'));
    assert.equal(shared, '...sharedCoverageExclude,', environment);
    // An entry in another form, such as a second shared list, must not go unnoticed.
    return entries.map((entry) => /^'([^']+)',$/.exec(entry)?.[1] ?? assert.fail(`Unexpected ${environment} exclusion: ${entry}`));
  });
  // Both configurations add these. They may only match tests and dependencies.
  assert.deepEqual(sharedCoverageExclude, ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}', '**/node_modules/**']);
  assert.deepEqual(sorted([...vitest, ...settings]), sorted(excludedBelow(dashboard).map((file) => file.slice(dashboard.length))));
});

test('the Django commands omit the same files in CI, the local helper and the docs', () => {
  const expected = excludedBelow('services/python/');
  for (const [file, commands] of [
    ['.github/workflows/django_python_coverage.yml', 1],
    ['scripts/coverage/django_coverage.py', 1],
    ['docs/TESTING.template.md', 2],
    ['services/python/django/README.template.md', 2],
  ]) {
    const omitted = captures(read(file), /--omit="?([^"\s]+)"/g);
    assert.equal(omitted.length, commands, `Django coverage commands in ${file}`);
    for (const list of omitted) {
      const [tests, ...patterns] = list.split(',');
      assert.equal(tests, '*/tests/*', file);
      assert.deepEqual(sorted(patterns), sorted(expected.map((path) => path.replace(/^.*\/src\//, '*/'))), file);
    }
  }
});

test('the Node tooling run excludes the same scripts', () => {
  const excluded = captures(read('.github/workflows/sonar.yml'), /--test-coverage-exclude='?([^'\s]+)/g);
  // Sonar classifies these as tests instead.
  const testSources = ['scripts/**/*.test.mjs', 'scripts/test-helpers.mjs'];
  assert.deepEqual(sorted(excluded), sorted([...excludedBelow('scripts/'), ...testSources]));
});

test('the ci-tooling flag covers every measured tooling source', () => {
  const measured = [
    ...captures(read('.github/workflows/sonar.yml'), /--test-coverage-include='?([^'\s]+)/g),
    ...captures(/^include =\n((?: .*\n)+)/m.exec(read('.github/ci-tooling.coveragerc'))[1], /\$\{GITHUB_WORKSPACE\?}\/(\S+)/g),
  ];
  assert.ok(measured.length > 1);
  const { paths } = codecov.flags['ci-tooling'];
  assert.deepEqual(measured.filter((source) => !paths.some((path) => (path.endsWith('/') ? source.startsWith(path) : source === path))), []);
});

test('the Python tooling run omits only tests', () => {
  const [, omitted] = /^omit =\n((?: .*\n)+)/m.exec(read('.github/ci-tooling.coveragerc'));
  assert.deepEqual(omitted.trim().split(/\s+/), ['${GITHUB_WORKSPACE?}/scripts/**/test_*.py']);
});
