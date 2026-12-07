import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertInOrder, temporaryDirectory } from '../test-helpers.mjs';

const githubDir = fileURLToPath(new URL('../../.github/', import.meta.url));
const actions = [
  { name: 'cache', upstream: 'actions/cache', inputs: ['path', 'key', 'restore-keys'] },
  { name: 'setup-python', upstream: 'actions/setup-python', inputs: ['python-version', 'cache', 'cache-dependency-path'] },
  { name: 'setup-node', upstream: 'actions/setup-node', inputs: ['node-version', 'cache', 'cache-dependency-path'] },
  { name: 'setup-go', upstream: 'actions/setup-go', inputs: ['go-version-file', 'cache', 'cache-dependency-path'] },
  { name: 'codecov-upload', upstream: 'codecov/codecov-action', inputs: ['files', 'flags', 'name', 'token', 'fail_ci_if_error', 'disable_search'] },
];

function readYaml(path) {
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
}

function yamlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFiles(path);
    return entry.isFile() && /\.ya?ml$/.test(entry.name) ? [path] : [];
  });
}

function references(source) {
  return [...source.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/gm)].map((match) => match[1]);
}

function localDependencies(source, dependencies = new Set()) {
  for (const reference of references(source)) {
    const match = /^\.\/\.github\/actions\/([a-z0-9-]+)$/.exec(reference);
    if (!match || dependencies.has(match[1])) continue;
    const name = match[1];
    dependencies.add(name);
    localDependencies(readYaml(join(githubDir, 'actions', name, 'action.yml')), dependencies);
  }
  return dependencies;
}

test('centralized action revisions occur only in their shared wrappers', () => {
  const sources = yamlFiles(githubDir).map((path) => ({ path, source: readYaml(path) }));
  for (const { name, upstream, inputs } of actions) {
    const wrapperPath = join(githubDir, 'actions', name, 'action.yml');
    const source = readYaml(wrapperPath);
    assert.match(source, /^ {2}using: composite$/m);
    const occurrences = sources.flatMap(({ path, source }) =>
      references(source).filter((ref) => ref.split('@')[0] === upstream).map((ref) => ({ path, ref })),
    );
    assert.equal(occurrences.length, 1, `${upstream} must have exactly one shared pin`);
    assert.equal(occurrences[0].path, wrapperPath, `${upstream} bypasses its wrapper`);
    assert.match(occurrences[0].ref.split('@')[1] ?? '', /^[a-f0-9]{40}$/, `${upstream} needs a full SHA`);
    assert.match(source, /^\s*uses: \S+@[a-f0-9]{40} +# v\d[^\r\n]*$/m);
    for (const input of inputs) {
      assert.ok(source.includes(`${input}: \${{ inputs.${input} }}`), `${name} must forward ${input}`);
    }
    assert.doesNotMatch(source, /\$\{\{\s*secrets\./, `${name} must receive secrets explicitly`);
  }
});

test('new wrappers preserve caller-selected execution and cache/upload defaults', () => {
  for (const name of ['setup-node', 'setup-go', 'codecov-upload']) {
    const source = readYaml(join(githubDir, 'actions', name, 'action.yml'));
    assert.match(source, /if: \$\{\{ always\(\) }}/, `${name} must respect callers running after failure`);
  }
  const node = readYaml(join(githubDir, 'actions', 'setup-node', 'action.yml'));
  assert.match(node, /node-version:\n[^\n]*\n {4}required: false\n {4}default: '[\d.]+'/);
  assert.match(node, /cache:\n[^\n]*\n {4}required: false\n {2}cache-dependency-path:/, 'Cache selection remains caller-controlled');
  const go = readYaml(join(githubDir, 'actions', 'setup-go', 'action.yml'));
  assert.match(go, /cache:\n[^\n]*\n {4}required: false\n {4}default: 'true'/);
  const codecov = readYaml(join(githubDir, 'actions', 'codecov-upload', 'action.yml'));
  assert.match(codecov, /fail_ci_if_error:\n[^\n]*\n {4}required: false\n {4}default: 'false'/);
  assert.match(codecov, /disable_search:\n[^\n]*\n {4}required: false\n {4}default: 'true'/);
});

test('cache wrapper supports restore-only access while preserving default saves and cache-hit output', () => {
  const source = readYaml(join(githubDir, 'actions', 'cache', 'action.yml'));
  assert.match(source, /restore-only:\n[^\n]*\n {4}required: false\n {4}default: 'false'/);
  assert.match(source, /value: \$\{\{ steps.cache.outputs.cache-hit \|\| steps.restore.outputs.cache-hit }}/);
  const steps = source.split('    - name: Restore cache only\n');
  assert.equal(steps.length, 2);
  assert.match(steps[0], /if: inputs.restore-only != 'true'\n +id: cache\n +uses: actions\/cache@[a-f0-9]{40}/);
  assert.match(steps[1], /if: inputs.restore-only == 'true'\n +id: restore\n +uses: actions\/cache\/restore@[a-f0-9]{40}/);
  const pins = [...source.matchAll(/uses: actions\/cache(?:\/restore)?@([a-f0-9]{40})/g)].map((match) => match[1]);
  assert.equal(pins.length, 2);
  assert.equal(pins[0], pins[1]);
  for (const step of steps) {
    for (const input of ['path', 'key', 'restore-keys']) {
      assert.ok(step.includes(`${input}: \${{ inputs.${input} }}`));
    }
  }
});

test('path-filtered workflows include the shared actions they consume', () => {
  for (const path of yamlFiles(join(githubDir, 'workflows'))) {
    const source = readYaml(path);
    const dependencies = localDependencies(source);
    // Each paths block is checked separately so both push and PRs are covered.
    const filters = [...source.matchAll(/^ +paths:[ \t]*\r?\n((?: +-[^\r\n]*(?:\r?\n|$))+)/gm)];
    for (const name of [...actions.map(({ name }) => name), 'setup-nextjs']) {
      if (!dependencies.has(name)) continue;
      for (const [, filter] of filters) {
        assert.ok(
          filter.includes(`.github/actions/${name}/**`) || /['"]\.github\/actions\/\*\*['"]/.test(filter),
          `${path} must trigger on changes to ${name} in every paths filter`,
        );
      }
    }
  }
});

test('dashboard setup reuses Node setup and the manifest npm pin without lifecycle scripts', () => {
  const source = readYaml(join(githubDir, 'actions', 'setup-nextjs', 'action.yml'));
  assert.deepEqual(references(source), ['./.github/actions/setup-node']);
  assert.match(source, /node-version: \$\{\{ inputs.node-version }}/);
  assert.match(source, /cache: npm/);
  assert.match(source, /cache-dependency-path: utils\/nextjs-dash\/package-lock.json/);
  assert.match(source, /require\('\.\/package.json'\)\.packageManager/);
  assert.ok(source.includes(String.raw`^npm@[0-9]+\.[0-9]+\.[0-9]+$`));
  assert.match(source, /npm install --global --ignore-scripts "\$package_manager"/);
  assert.match(source, /run: npm ci --ignore-scripts/);
  assert.equal((source.match(/working-directory: \$\{\{ github.workspace }}\/utils\/nextjs-dash/g) ?? []).length, 2);
  assert.doesNotMatch(source, /always\(\)/, 'Install steps must not run after failed setup');
  const manifest = JSON.parse(readFileSync(new URL('../../utils/nextjs-dash/package.json', import.meta.url), 'utf8'));
  assert.match(manifest.packageManager, /^npm@\d+\.\d+\.\d+$/);
  const workflow = readYaml(join(githubDir, 'workflows', 'nextjs_dash_quality.yml'));
  assert.ok(references(workflow).includes('./.github/actions/setup-nextjs'));
  assert.doesNotMatch(workflow, /npm install --global|npm ci/);
});

test('dashboard setup rejects invalid npm pins before invoking npm', (t) => {
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
  if (!existsSync(bash)) return t.skip('Bash is not installed');
  const root = temporaryDirectory(t, 'obbench-nextjs-setup-');
  const bin = join(root, 'bin');
  const log = join(root, 'npm.log');
  mkdirSync(bin);
  writeFileSync(join(bin, 'node'), '#!/usr/bin/env bash\nif [[ "$NODE_FAILURE" == true ]]; then exit 1; fi\nprintf "%s" "$PACKAGE_MANAGER"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), '#!/usr/bin/env bash\nprintf "%s\\n" "$@" >> "$NPM_LOG"\n', { mode: 0o755 });
  const action = readYaml(join(githubDir, 'actions', 'setup-nextjs', 'action.yml'));
  const body = /run: \|\n((?: {8}[^\n]*\n)+)/.exec(action)?.[1].replace(/^ {8}/gm, '');
  assert.ok(body, 'The bootstrap install command must be tested directly');
  const shellPath = (path) => path.replaceAll('\\', '/').replace(/^([a-z]):/i, (_, drive) => `/${drive.toLowerCase()}`);
  const run = (packageManager, nodeFailure = false) => {
    writeFileSync(log, '');
    return spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', `export PATH="$TEST_BIN:$PATH"\n${body}`], {
      cwd: root, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, TEST_BIN: shellPath(bin), NPM_LOG: shellPath(log), PACKAGE_MANAGER: packageManager, NODE_FAILURE: String(nodeFailure) },
    });
  };
  const valid = run('npm@12.2.3');
  assert.equal(valid.error, undefined);
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(readFileSync(log, 'utf8'), 'install\n--global\n--ignore-scripts\nnpm@12.2.3\n');
  for (const invalid of ['', 'npm@latest', 'npm@12.2.3\ninvalid', '--registry=untrusted', 'npm@12.2.3; touch marker', '$(touch marker)']) {
    const result = run(invalid);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0, invalid);
    assert.equal(readFileSync(log, 'utf8'), '', `npm must not run for ${JSON.stringify(invalid)}`);
  }
  assert.notEqual(run('npm@12.2.3', true).status, 0);
  assert.equal(readFileSync(log, 'utf8'), '');
  assert.equal(existsSync(join(root, 'marker')), false);
});

test('Go quality matrix preserves independent checks and Pages artifact contracts', () => {
  const source = readYaml(join(githubDir, 'workflows', 'go_quality.yml'));
  assert.match(source, /name: \$\{\{ matrix.check_name }}/);
  assert.match(source, /fail-fast: false/);
  assert.match(source, /go-version-file: \$\{\{ matrix.module_dir }}\/go.mod/);
  assert.match(source, /REPORT_TITLE: \$\{\{ matrix.report_title }}/);
  assert.match(source, /name: \$\{\{ matrix.artifact_name }}/);
  assert.match(source, /path: \$\{\{ matrix.module_dir }}\/quality-report\//);
  const entries = [...source.matchAll(/- module_dir: ([^\n]+)\n +check_name: ([^\n]+)\n +report_title: ([^\n]+)\n +artifact_name: ([^\n]+)/g)];
  assert.deepEqual(entries.map((entry) => entry.slice(1)), [
    ['services/go/enhanced', 'Enhanced — lint, vet & test', 'Go Enhanced Service', 'quality-report-go'],
    ['services/go/simple', 'Simple — lint, vet, test & build', 'Go Simple Service', 'quality-report-go-simple'],
  ]);
  const catalog = readFileSync(new URL('../pages/report-catalog.json', import.meta.url), 'utf8');
  for (const entry of entries) assert.ok(catalog.includes(entry[4]));
  assert.equal((source.match(/uses: golangci\/golangci-lint-action@/g) ?? []).length, 1);
  assert.match(source, /install-mode: none/);
  assert.match(source, /install-only: true/);
  assert.match(source, /run: node scripts\/ci\/release-lock\.mjs golangci-lint\n/);
  for (const path of ['scripts/ci/release-lock*.mjs', '.github/golangci-lint-lock.json', '.github/actions/download-verified/**']) {
    assert.equal(source.split(`- '${path}'`).length - 1, 2, path);
  }
});

test('Sonar tooling coverage runs every script suite apart from deliberate exclusions', () => {
  const sonar = readYaml(join(githubDir, 'workflows', 'sonar.yml'));
  const step = sonar.split('- name: Measure JavaScript tooling coverage\n')[1]?.split('\n      - name: ')[0];
  assert.ok(step, 'sonar.yml: Measure JavaScript tooling coverage');
  const folders = /scripts\/\{([\w,-]+)\}\/\*\.test\.mjs/.exec(step)?.[1].split(',') ?? [];
  // These suites check workflow or built-site policy, or exercise a helper excluded from coverage.
  const excluded = new Set(['scripts/capture-check.test.mjs', 'scripts/pages/codeql-workflow.test.mjs', 'scripts/pages/docs-security.test.mjs']);
  const scripts = fileURLToPath(new URL('../', import.meta.url));
  const suites = readdirSync(scripts, { recursive: true })
    .map((file) => `scripts/${String(file).replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.test.mjs') && !file.includes('/node_modules/'));
  const uncovered = suites.filter((file) => !excluded.has(file) && !step.includes(file)
    && !folders.includes(file.slice('scripts/'.length, file.lastIndexOf('/'))));
  // A new script folder silently drops its helpers from Sonar's new-code coverage.
  assert.deepEqual(uncovered, [], 'Add the suite or its folder to the Sonar coverage step');
});

test('coverage helper consumers trigger on helper changes and CI runs its unit tests', () => {
  for (const [workflow, formats] of [
    ['django_python_coverage', ['python']], ['go_coverage', ['go']],
    ['java_coverage', ['java']], ['nextjs_dash_quality', ['nextjs']],
  ]) {
    const source = readYaml(join(githubDir, 'workflows', `${workflow}.yml`));
    if (source.includes('  workflow_call:')) {
      assert.ok(readYaml(join(githubDir, 'workflows', 'sonar.yml')).includes(`uses: ./.github/workflows/${workflow}.yml`));
      continue;
    }
    for (const format of formats) assert.ok(source.includes(`coverage_summary.py" ${format}\n`));
    for (const path of ['scripts/coverage/coverage_summary.py', 'scripts/coverage/test_coverage_summary.py', 'scripts/coverage/coverage_gate.py', 'scripts/coverage/test_coverage_gate.py', 'scripts/coverage/coverage-thresholds.json']) {
      assert.equal(source.split(`- '${path}'`).length - 1, 2, `${workflow} needs push and PR helper triggers`);
    }
  }
  const check = readYaml(join(githubDir, 'workflows', 'framework_versions.yml'));
  assert.match(check, /python -m unittest discover -s scripts\/coverage -p test_coverage_summary.py -v/);
  assert.match(check, /python -m unittest discover -s scripts\/coverage -p test_coverage_gate.py -v/);
});

test('Qodana fallback uses the version and checksum lock and bounded archive retries', () => {
  const source = readYaml(join(githubDir, 'workflows', 'qodana_code_quality.yml'));
  assert.equal(source.split("- '.github/qodana-cli-lock.json'").length - 1, 1);
  assert.match(source, /pull_request:\n {2}push:/);
  assert.match(source, /run: node scripts\/scanners\/qodana-scopes.mjs/);
  // The lock supplies version, digest and the asset-ID fallback; download-verified retries and verifies.
  const download = source.split('      - name: Download Qodana CLI\n')[1].split('\n      - name: ')[0];
  assert.match(download, /timeout-minutes: 10\n/);
  for (const output of ['url', 'fallback_url', 'sha256']) {
    assert.ok(download.includes(`\${{ steps.cli_pin.outputs.${output} }}`), output);
  }
});

// Threshold enforcement stays inside each module job; report uploads survive failures.
test('all coverage jobs enforce hard module gates without review or artifact aggregation', () => {
  for (const workflow of ['java_coverage', 'go_coverage', 'django_python_coverage', 'nextjs_dash_quality']) {
    const source = readYaml(join(githubDir, 'workflows', `${workflow}.yml`));
    assert.match(source, /run: python3 "\$GITHUB_WORKSPACE\/scripts\/coverage\/coverage_gate\.py"/);
    assert.doesNotMatch(source, /coverage-review|coverage-gate-review|coverage-verdict|continue-on-error|coverage-status/);
    assert.doesNotMatch(source, /download-artifact/);
    // The SonarQube Cloud caller owns concurrency; a nested group could collide with it.
    assert.doesNotMatch(source, /^concurrency:/m, `${workflow} must not declare its own concurrency`);
    assert.match(source, /fail-fast: false|name: Dashboard Coverage/);
  }
  const sonar = readYaml(join(githubDir, 'workflows', 'sonar.yml'));
  assert.match(sonar, /^concurrency:\n {2}group: sonar-[^\n]+\n {2}cancel-in-progress: \$\{\{ github.event_name == 'pull_request' }}\n/m);
  const django = readYaml(join(githubDir, 'workflows', 'django_python_coverage.yml'));
  assert.match(django, /django-common --report/);
  const dashboard = readYaml(join(githubDir, 'workflows', 'nextjs_dash_quality.yml'));
  assert.match(dashboard, /id: coverage_dom\n +if: always\(\) && !cancelled\(\) && steps\.coverage_node\.outcome != 'skipped'\n/);
});

test('dashboard quality collects coverage once and preserves the required coverage check', () => {
  const source = readYaml(join(githubDir, 'workflows', 'nextjs_dash_quality.yml'));
  const quality = /^ {2}quality:\n([\s\S]*?)(?=^ {2}coverage:)/m.exec(source)?.[1];
  const coverage = /^ {2}coverage:\n([\s\S]*)/m.exec(source)?.[1];
  assert.ok(quality, 'Quality job must own coverage collection and the build');
  assert.ok(coverage, 'Dashboard Coverage must remain a required evidence check');
  for (const environment of ['node', 'dom']) {
    assert.equal((source.match(new RegExp(`run: npm run test:coverage:${environment}\\n`, 'g')) ?? []).length, 1);
    assert.ok(quality.includes(`coverage_${environment}: \${{ steps.coverage_${environment}.outcome }}`));
  }
  assert.match(quality, /coverage_gate: \$\{\{ steps.coverage_gate.outcome }}/);
  assert.match(quality, /id: coverage_gate\n +if: always\(\) && !cancelled\(\)\n +run: python3 "\$GITHUB_WORKSPACE\/scripts\/coverage\/coverage_gate.py" nextjs-dash/);
  assert.match(quality, /run: npm run build:compile\n/);
  assertInOrder(quality, ['id: coverage_gate', 'run: npm run build:compile'], 'The coverage gate runs before the build');
  assert.match(coverage, /name: Dashboard Coverage\n +needs: quality\n +if: always\(\) && !cancelled\(\)/);
  for (const [variable, output] of [['NODE', 'node'], ['DOM', 'dom'], ['GATE', 'gate']]) {
    assert.ok(coverage.includes(`${variable}_OUTCOME: \${{ needs.quality.outputs.coverage_${output} }}`));
    assert.ok(coverage.includes(`test "$${variable}_OUTCOME" = success`));
  }
  assert.doesNotMatch(coverage, /uses:|npm run|continue-on-error/);
});

test('coverage policy inventory matches the application workflow matrices', () => {
  const { modules } = JSON.parse(readFileSync(new URL('../coverage/coverage-thresholds.json', import.meta.url), 'utf8'));
  for (const [workflow, format, nameKey] of [
    ['go', 'go', 'name'], ['django_python', 'python', 'summary_name'],
  ]) {
    const source = readYaml(join(githubDir, 'workflows', `${workflow}_coverage.yml`));
    const entries = [...source.matchAll(new RegExp(`- ${nameKey}: ([a-z0-9-]+)`, 'g'))].map((match) => match[1]);
    const configured = Object.entries(modules).filter(([name, module]) => module.format === format && name !== 'django-common');
    assert.deepEqual(entries.sort(), configured.map(([name]) => name).sort());
    for (const [name, module] of configured) {
      assert.ok(source.includes(`module_dir: ${module.path}\n`), `${name} path must match its workflow`);
    }
  }
  assert.equal(modules['nextjs-dash'].path, 'utils/nextjs-dash');
  assert.equal(modules['django-common'].path, 'services/python/django/gunicorn/common/src/obbench_django_common');
});

test('local build entry points enforce coverage and Docker retains its gate dependency', () => {
  const read = (relative) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
  const dashboard = JSON.parse(read('utils/nextjs-dash/package.json'));
  assert.equal(dashboard.scripts.prebuild, 'npm run verify');
  assert.equal(dashboard.scripts.verify, 'npm run check && npm run test:coverage');
  assert.equal(dashboard.scripts.check, 'npm run format:check && npm run lint && npm run typecheck');
  assert.equal(dashboard.scripts.build, 'next build');
  assert.equal(dashboard.scripts['build:compile'], 'next build');
  assert.match(dashboard.scripts['test:coverage'], /test:coverage:node && npm run test:coverage:dom && npm run test:coverage:check/);
  assert.equal(dashboard.scripts['test:coverage:check'], 'node scripts/coverage-gate.mjs');
  for (const module of ['enhanced', 'simple']) {
    const make = read(`services/go/${module}/Makefile`);
    assert.match(make, /build: coverage\n\tgo build/);
    assert.match(make, /go build -o bin\/server \.\/cmd\/server/);
    assert.match(read(`services/go/${module}/.gitignore`), /^bin\/$/m);
    assert.ok(make.includes(`coverage_gate.py go-${module}`));
  }
  assert.match(readYaml(join(githubDir, 'workflows/go_quality.yml')), /run: go build \.\/\.\.\./);
  for (const [directory, module] of [['WSGI', 'django-platform'], ['ASGI', 'django-reactive'], ['common', 'django-common']]) {
    const make = read(`services/python/django/gunicorn/${directory}/Makefile`);
    assert.match(make, /build: coverage/);
    assert.ok(make.includes(`django_coverage.py ${module}`));
  }
  const docker = read('utils/nextjs-dash/Dockerfile');
  assert.match(docker, /npm run test:coverage:check && \\\n +touch \/tmp\/\.quality-ok/);
  assert.match(docker, /COPY --from=quality \/tmp\/\.quality-ok \/tmp\/\.quality-ok/);
  assert.match(read('utils/nextjs-dash/.dockerignore'), /!scripts\/coverage-gate\.mjs/);
  const workflow = readYaml(join(githubDir, 'workflows', 'nextjs_dash_quality.yml'));
  assert.match(workflow, /run: npm run build:compile\n/);
  assert.doesNotMatch(workflow, /run: npm run (?:build|verify|test:coverage)\n/);
  assert.doesNotMatch(workflow, /run: npm run test:(node|dom)\n/);
});
