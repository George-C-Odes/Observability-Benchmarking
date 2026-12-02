import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { parseColonEnv } from '../readmes/render-readmes.mjs';
import { modules } from '../coverage/java-modules.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workflow = readFileSync(join(root, '.github/workflows/codeql.yml'), 'utf8').replaceAll('\r\n', '\n');
const { JAVA_MAJOR_VERSION: javaMajor } = parseColonEnv(readFileSync(join(root, 'compose/.env'), 'utf8'));

// Inspect the actual workflow, not a duplicate implementation of its build policy.
function step(name) {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `Missing step: ${name}`);
  const end = workflow.indexOf('\n      - name: ', start + marker.length);
  return workflow.slice(start, end === -1 ? undefined : end);
}

function jvmModules(directory) {
  const modules = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== 'native' && entry.name !== 'target') {
      modules.push(...jvmModules(path));
    } else if (entry.isFile() && entry.name === 'pom.xml') {
      const module = relative(root, dirname(path)).split(sep).join('/');
      if (module.split('/').includes('jvm')) modules.push(module);
    }
  }
  return modules;
}

test('every matrix language initializes, analyzes and uploads without change-based skips', () => {
  assert.doesNotMatch(step('Initialize CodeQL'), /^ {8}if:/m);
  assert.match(step('Initialize CodeQL'), /id: codeql-init/);
  assert.match(step('Perform CodeQL Analysis'), /^ {8}if: always\(\) && !cancelled\(\) && steps.codeql-init.outcome == 'success'\s*$/m);
  assert.match(step('Upload SARIF artifact'), /^ {8}if: always\(\) && !cancelled\(\)\s*$/m);
  assert.doesNotMatch(workflow, /java-changes|has_modules|git diff/);
  assert.match(workflow, /language: java-kotlin\s+(?:#[^\n]*\n\s+)*build-mode: manual/);
  assert.match(step('Initialize CodeQL'), /CODEQL_OVERLAY_DATABASE_MODE:.*'none'/);
});

test('Java setup and compilation depend only on the matrix language', () => {
  assert.match(javaMajor, /^[1-9]\d*$/);
  for (const name of ['Set up JDK', 'Build Java modules']) {
    assert.match(step(name), /^ {8}if: matrix\.language == 'java-kotlin'\s*$/m);
  }
  const setup = step('Set up JDK');
  assert.match(setup, /uses: \.\/\.github\/actions\/setup-java\n/);
  assert.doesNotMatch(setup, /java-version:|distribution:/, 'The composite default supplies the CI JDK');
  assert.match(setup, /^ {10}cache: maven$/m);
});

test('the setup-java composite is the single CI JDK pin and matches compose/.env', () => {
  const action = readFileSync(join(root, '.github/actions/setup-java/action.yml'), 'utf8').replaceAll('\r\n', '\n');
  const input = action.split('\n  java-version:\n')[1].split('\n  cache:')[0];
  assert.ok(input.includes(`\n    default: '${javaMajor}'`), `setup-java must default to JDK ${javaMajor}`);
  assert.match(action, /\n  distribution:\n[^]*?\n    default: temurin\n/);
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const text = readFileSync(join(root, '.github/workflows', file), 'utf8');
    assert.doesNotMatch(text, /java-version:|distribution: '?temurin|Set up JDK \d/, `${file} must inherit the CI JDK`);
  }
});

test('Go setup precedes CodeQL initialization so manual builds use its tracing wrapper', () => {
  const setup = step('Set up Go');
  assert.match(setup, /^ {8}if: matrix\.language == 'go'$/m);
  assert.match(setup, /uses: \.\/\.github\/actions\/setup-go/);
  assert.match(setup, /go-version-file: services\/go\/enhanced\/go.mod/);
  assert.match(setup, /cache-dependency-path: services\/go\/\*\*\/go.sum/);
  const init = workflow.indexOf('      - name: Initialize CodeQL\n');
  const build = workflow.indexOf('      - name: Build Go modules\n');
  const analyze = workflow.indexOf('      - name: Perform CodeQL Analysis\n');
  assert.ok(workflow.indexOf('      - name: Set up Go\n') < init, 'setup-go must not replace the tracing wrapper after init');
  assert.ok(init < build && build < analyze, 'Manual Go builds must run inside the initialized tracing session');
  assert.doesNotMatch(workflow.slice(init, analyze), /uses: .*actions\/setup-go/);
  assert.equal((workflow.match(/uses: \.\/\.github\/actions\/setup-go/g) || []).length, 1);
});

test('every language uses a verified local bundle and the wrapper forwards tools', () => {
  // Resolver unit tests run once in Workflow Quality, not in every language leg.
  assert.doesNotMatch(step('Resolve CodeQL bundle'), /node --test/);
  assert.ok(readFileSync(join(root, '.github/workflows/workflow_quality.yml'), 'utf8').includes('scripts/ci/codeql-bundle.test.mjs'));
  assert.match(step('Resolve CodeQL bundle'), /CODEQL_LANGUAGE: \$\{\{ matrix.language }}/);
  const download = step('Download CodeQL bundle');
  assert.match(download, /uses: \.\/\.github\/actions\/download-verified\n/);
  for (const [input, output] of [['url', 'download_url'], ['fallback-url', 'api_url'], ['sha256', 'sha256']]) {
    assert.ok(download.includes(`${input}: \${{ steps.bundle.outputs.${output} }}`), input);
  }
  assert.ok(download.includes('output: ${{ runner.temp }}/codeql-bundle.tar.zst'));
  assert.match(step('Initialize CodeQL'), /tools: \$\{\{ runner.temp }}\/codeql-bundle.tar.zst/);
  const wrapper = readFileSync(join(root, '.github/actions/codeql-action/action.yml'), 'utf8');
  assert.match(wrapper, /tools: \$\{\{ inputs.tools }}/);
  assert.equal(workflow.split("- 'scripts/ci/codeql-bundle*.mjs'").length - 1, 2);
});

test('fresh Java databases compile all JVM services plus the orchestrator, excluding native builds', () => {
  const build = step('Build Java modules');
  assert.match(build, /node scripts\/coverage\/java-modules.mjs --paths > "\$RUNNER_TEMP\/codeql-java-modules"/);
  assert.match(build, /mapfile -t build_modules < "\$RUNNER_TEMP\/codeql-java-modules"/);
  const declared = modules.map((module) => module.module_dir);
  const expected = jvmModules(join(root, 'services/java'));
  assert.ok(expected.length > 0);
  assert.ok(existsSync(join(root, 'utils/orchestrator/pom.xml')));
  assert.deepEqual(declared.sort(), [...expected, 'utils/orchestrator'].sort());
  assert.equal((build.match(/mapfile -t build_modules/g) || []).length, 1, 'Do not narrow the registry by changed paths');
  // Compilation is one parallel reactor generated from the same inventory; Checkstyle
  // remains a per-module loop so its warnings JSON keeps module identities.
  assert.match(build, /reactor_pom="\$\(node scripts\/ci\/codeql-java-reactor\.mjs\)"\n/);
  assert.match(build, /mvn -f "\$reactor_pom" -T 1C compile -DskipTests -B -q \\\n +-Dcheckstyle\.skip=true '-P!quality'\n/);
  assert.equal((build.match(/ compile /g) || []).length, 1, 'Compile every module once, in the reactor');
  assert.equal(build.split('for mod_dir in "${build_modules[@]}"; do').length - 1, 1);
  assert.match(build, /quality_cmd=\(mvn -f "\$mod_dir\/pom\.xml" checkstyle:check -B\)/);
  for (const paths of workflow.split(/^ {2}(?:pull_request|push):\n/m).slice(1, 3)) {
    assert.ok(paths.includes("- 'scripts/ci/codeql-java-reactor*.mjs'"), 'Reactor changes must trigger CodeQL');
  }
});

test('CodeQL keeps its language category and per-language SARIF artifacts', () => {
  assert.ok(step('Perform CodeQL Analysis').includes('category: "/language:${{ matrix.language }}"'));
  assert.ok(step('Upload SARIF artifact').includes('name: codeql-sarif-${{ matrix.language }}'));
  assert.match(step('Download all SARIF artifacts'), /merge-multiple: false/);
});

test('optional build warnings use a zero-match-safe pattern and retain the report input path', () => {
  const download = step('Download build warnings');
  assert.match(download, /^ {10}pattern: codeql-build-warnings$/m);
  assert.doesNotMatch(download, /^ {10}name:/m);
  assert.match(download, /^ {10}path: \.codeql-build-warnings$/m);
  assert.match(download, /^ {10}merge-multiple: true$/m);
  assert.match(step('Upload build warnings'), /^ {10}name: codeql-build-warnings$/m);
});

test('Java quality failures remain blocking only after analysis and artifact uploads', () => {
  const gate = workflow.indexOf('      - name: Fail on Java quality violations\n');
  for (const name of ['Perform CodeQL Analysis', 'Upload SARIF artifact', 'Upload build warnings']) {
    assert.ok(gate > workflow.indexOf(`      - name: ${name}\n`));
  }
  assert.match(step('Fail on Java quality violations'), /steps\.build-java\.outputs\.java_quality_failed == '1'/);
  assert.match(step('Fail on Java quality violations'), /exit 1/);
});


