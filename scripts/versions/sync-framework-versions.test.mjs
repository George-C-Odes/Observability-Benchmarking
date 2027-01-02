import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { loadManifestTemplatePaths, parseColonEnv, resolveRepoPath } from '../readmes/render-readmes.mjs';
import {
  frameworkVersionKeys, generatedFrameworkPaths, syncFrameworkVersions, syncPythonDefault, syncSonarPythonVersion,
} from './sync-framework-versions.mjs';
import { syncNextjsTags } from './sync-nextjs-tags.mjs';
import { compiledLocks } from './sync-django-versions.mjs';
import { temporaryDirectory } from '../test-helpers.mjs';
import { dashboardPackageVersions } from './image-tags.mjs';

function repositoryFiles() {
  const result = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: resolveRepoPath('.'), encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr);
  // Audit new source too, while allowing files deleted in the working tree.
  return [...new Set(result.stdout.split('\0').filter((file) => file && existsSync(resolveRepoPath(file))))];
}

test('canonical inventory covers exactly the active env version variables', () => {
  const variables = parseColonEnv(readFileSync(resolveRepoPath('compose/.env'), 'utf8'));
  assert.deepEqual([...frameworkVersionKeys].sort(), Object.keys(variables).filter((key) => key.endsWith('_VERSION') && !key.startsWith('JAVA_')).sort());
  assert.equal(new Set(frameworkVersionKeys).size, 18);
});

test('Pekko build wiring forwards independent HTTP and Core versions to Maven', () => {
  const compose = readFileSync(resolveRepoPath('compose/docker-compose.yml'), 'utf8');
  const service = compose.slice(compose.indexOf('\n  pekko-jvm:'), compose.indexOf('\n  go:'));
  assert.match(service, /image: pekko-jvm:[\d.]+-java\d+/);
  const dockerfile = readFileSync(resolveRepoPath('services/java/pekko/jvm/Dockerfile'), 'utf8');
  for (const [key, property] of [['PEKKO_VERSION', 'pekko.version'], ['PEKKO_CORE_VERSION', 'pekko.core.version']]) {
    assert.ok(service.includes(`${key}: \${${key}}`), key);
    assert.equal(dockerfile.split(`-D${property}=\${${key}}`).length - 1, 2, 'Offline resolution and packaging must use the same pins');
  }
  const pom = readFileSync(resolveRepoPath('services/java/pekko/jvm/pom.xml'), 'utf8');
  for (const artifact of ['stream', 'slf4j']) {
    assert.match(pom, new RegExp(`<artifactId>pekko-${artifact}_3</artifactId>\\s*<version>\\$\\{pekko\\.core\\.version}</version>`));
  }
});

test('integration-test version reporting includes both Pekko release lines', () => {
  const runner = readFileSync(resolveRepoPath('integration-tests/run-integration-tests.sh'), 'utf8');
  const versions = runner.match(/load_versions\(\) \{[\s\S]*?for key in ([\s\S]*?); do/)[1];
  for (const key of ['PEKKO_VERSION', 'PEKKO_CORE_VERSION']) {
    assert.match(versions, new RegExp(`\\b${key}\\b`));
  }
});

test('Python runtime default follows the env without changing action pins or caller overrides', () => {
  const original = readFileSync(resolveRepoPath('.github/actions/setup-python/action.yml'), 'utf8');
  const updated = syncPythonDefault(original, '3.14.2');
  assert.equal(updated, original.replace(/default: '[^']+'/m, "default: '3.14.2'"));
  assert.equal(syncPythonDefault(updated, '3.14.2'), updated);
  assert.equal(syncPythonDefault(original.replaceAll('\n', '\r\n'), '3.14.2'), updated.replaceAll('\n', '\r\n'));
  assert.throws(() => syncPythonDefault(original, '3.14.2rc1'), /stable/);
  assert.throws(() => syncPythonDefault('name: invalid\n', '3.14.2'), /Missing/);
});

test('Sonar follows Python major/minor only, preserving encoding, scope, comments and CRLF', () => {
  const original = '# sonar.python.version=2.7\nsonar.python.version=3.13\nsonar.sourceEncoding=UTF-8\nsonar.exclusions=docs/vendor/**\n';
  const updated = original.replace('sonar.python.version=3.13', 'sonar.python.version=3.14');
  assert.equal(syncSonarPythonVersion(original, '3.14.2'), updated);
  assert.equal(syncSonarPythonVersion(updated, '3.14.99'), updated);
  assert.equal(syncSonarPythonVersion(original.replaceAll('\n', '\r\n'), '3.14.2'), updated.replaceAll('\n', '\r\n'));
  for (const invalid of [undefined, null, {}, '3.14', '3.14.2rc1', '3.14.2\n', '3.14.2\r\n', '3.14.2\nsonar.exclusions=**']) {
    assert.throws(() => syncSonarPythonVersion(original, invalid), /stable/);
    assert.throws(() => syncPythonDefault('', invalid), /stable/);
  }
  assert.throws(() => syncSonarPythonVersion('# sonar.python.version=3.13\n', '3.14.2'), /one Sonar/);
  assert.throws(() => syncSonarPythonVersion(`${original}sonar.python.version=3.12\n`, '3.14.2'), /one Sonar/);
  const checkedIn = readFileSync(resolveRepoPath('.sonarcloud.properties'), 'utf8');
  const variables = parseColonEnv(readFileSync(resolveRepoPath('compose/.env'), 'utf8'));
  assert.equal(syncSonarPythonVersion(checkedIn, variables.PYTHON_VERSION), checkedIn);
  assert.match(checkedIn, /^sonar.sourceEncoding=UTF-8\r?$/m);
  assert.doesNotMatch(checkedIn, /^sonar\.(?:inclusions|sources|issue\.ignore|test\.exclusions)/m);
});

test('Sonar excludes only verified binary images and all other tracked files are valid UTF-8', () => {
  const config = readFileSync(resolveRepoPath('.sonarcloud.properties'), 'utf8');
  const matches = [...config.matchAll(/^sonar\.exclusions=([^\r\n]*)/gm)];
  assert.equal(matches.length, 1, 'Keep one reviewed source exclusion setting');
  const exclusions = matches[0][1].split(',');
  assert.deepEqual(exclusions, ['**/*.png', '**/*.ico'], 'Do not exclude source files or entire directories');
  const excluded = (file) => exclusions.some((pattern) => path.posix.matchesGlob(file, pattern));
  const tracked = repositoryFiles();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const icoSignature = Buffer.from([0x00, 0x00, 0x01, 0x00]);
  let images = 0;
  for (const file of tracked) {
    const bytes = readFileSync(resolveRepoPath(file));
    if (excluded(file)) {
      const signature = file.endsWith('.png') ? pngSignature : icoSignature;
      assert.ok(bytes.subarray(0, signature.length).equals(signature), `Excluded file is not a verified image: ${file}`);
      images++;
      continue;
    }
    let text;
    assert.doesNotThrow(() => { text = decoder.decode(bytes); }, `Invalid UTF-8 in tracked text: ${file}`);
    assert.ok(!text.includes('\ufffd'), `Literal replacement character in ${file}; use an escape in intentional fixtures`);
    assert.ok(!text.includes('\0'), `Unexpected binary/NUL content in tracked text: ${file}`);
  }
  assert.ok(images > 0, 'Exercise actual binary assets, not just exclusion syntax');
  for (const file of [
    'docs/favicon.svg', 'utils/nextjs-dash/public/favicon.svg', 'scripts/versions/renovate-framework-sync.mjs',
    'services/python/django/gunicorn/common/src/obbench_django_common/views.py',
    'services/go/fiber/cmd/server/main.go', 'utils/nextjs-dash/app/page.tsx', '.sonarcloud.properties',
  ]) assert.equal(excluded(file), false, `Text source must remain in scope: ${file}`);
});

test('Sonar classifies tracked non-Java tests and helpers without excluding production roots', () => {
  const config = readFileSync(resolveRepoPath('.sonarcloud.properties'), 'utf8');
  const values = new Map(config.split(/\r?\n/).filter((line) => line.startsWith('sonar.')).map((line) => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator), line.slice(separator + 1)];
  }));
  const roots = values.get('sonar.tests').split(',');
  const patterns = values.get('sonar.test.inclusions').split(',');
  assert.ok(roots.every((root) => root && !/[*?\\]/.test(root)), 'Candidate roots must be literal repo paths');
  for (const root of roots) {
    const entry = statSync(resolveRepoPath(root));
    assert.ok(entry.isDirectory() || entry.isFile(), `Missing candidate root: ${root}`);
  }
  const isTest = (file) => roots.some((root) => file === root || file.startsWith(`${root}/`))
    && patterns.some((pattern) => path.posix.matchesGlob(file, pattern));
  const tracked = repositoryFiles();
  const tests = tracked.filter((file) => file.endsWith('.test.mjs') || file.endsWith('_test.go')
    || (file.endsWith('.py') && (path.posix.basename(file).startsWith('test_') || file.includes('/tests/')))
    || file.startsWith('utils/nextjs-dash/__tests__/'));
  assert.ok(tests.length > 50, 'Verify a nonempty multi-language inventory');
  for (const file of [...tests, 'scripts/test-helpers.mjs', 'utils/nextjs-dash/vitest.setup.ts']) {
    assert.ok(isTest(file), `Unclassified test/helper: ${file}`);
  }
  for (const file of [
    'scripts/versions/renovate-framework-sync.mjs', 'scripts/versions/sync-framework-versions.mjs', 'scripts/scanners/run-qodana-python.py',
    'integration-tests/parity.py', 'integration-tests/results.py', 'services/python/django/gunicorn/sync_build_locks.py',
    'services/python/django/gunicorn/common/src/obbench_django_common/views.py',
    'services/python/django/gunicorn/WSGI/src/manage.py', 'services/go/fiber/cmd/server/main.go',
    'services/go/fiber/internal/handlers/hello.go', '.github/dockerfile-resolver/main.go', '.github/requirements/bump_pins.py',
    'utils/nextjs-dash/app/page.tsx',
    'utils/nextjs-dash/scripts/coverage-gate.mjs', 'utils/nextjs-dash/scripts/sse-smoke.mjs',
    'utils/orchestrator/scripts/direct-sse-smoke.mjs',
  ]) assert.equal(isTest(file), false, `Production path must not be a test: ${file}`);
  for (const file of tracked.filter((file) => file.includes('/src/main/java/') && file.endsWith('.java'))) {
    assert.equal(isTest(file), false, `Java production path must not be a test: ${file}`);
  }
  assert.ok(roots.every((root) => !root.startsWith('services/java')
    && (!root.startsWith('utils/orchestrator') || root === 'utils/orchestrator/scripts')),
    'Java keeps automatic Maven/Gradle classification');
  assert.equal(syncSonarPythonVersion(config, '3.14.99'), config.replace(/^sonar.python.version=.*$/m, 'sonar.python.version=3.14'));
});

test('generated allowlist includes all target classes, but never scripts or source templates', () => {
  const files = generatedFrameworkPaths();
  assert.equal(new Set(files).size, files.length);
  for (const file of [
    'utils/orchestrator/pom.xml', '.github/actions/setup-python/action.yml', '.sonarcloud.properties',
    '.github/go-tools/go.mod', '.github/dockerfile-resolver/go.mod', 'services/python/django/gunicorn/dependencies.lock',
    'README.md', 'services/java/quarkus/native/pom.xml', '.github/requirements/python-ci.txt',
    'services/java/vertx/jvm/README.md',
    'services/java/pekko/jvm/README.md',
  ]) assert.ok(files.includes(file), file);
  assert.ok(files.some((file) => file.startsWith('.run/[build-img]')));
  assert.ok(files.every((file) => !file.includes('\\') && !file.includes('..') && !file.includes('.template.') && !file.startsWith('scripts/')));
  for (const file of files) assert.ok(readFileSync(resolveRepoPath(file)).length, file);
});

test('Next.js tag check verifies Compose, build configurations and rendered documentation', () => {
  const results = syncNextjsTags({ check: true });
  const files = results.map(({ filePath }) => path.relative(resolveRepoPath('.'), filePath).split(path.sep).join('/'));
  assert.ok(files.includes('compose/utils.yml'));
  assert.ok(files.includes('.run/[build-img] Next.js Dashboard.run.xml'));
  assert.ok(files.includes('utils/nextjs-dash/README.md'));
  assert.ok(results.every(({ changed }) => !changed));
});

test('read-only check covers every generated family and finds the checked-in files current', () => {
  // The CLI test below runs copies in a temporary workspace; this exercises the same
  // pipeline in-process against the repository, as the framework_versions workflow does.
  const tracked = generatedFrameworkPaths().map((file) => [file, readFileSync(resolveRepoPath(file), 'utf8')]);
  const results = syncFrameworkVersions({ check: true });
  const files = new Set(results.map(({ filePath }) => path.relative(resolveRepoPath('.'), filePath).split(path.sep).join('/')));
  for (const file of ['utils/orchestrator/pom.xml', '.github/actions/setup-python/action.yml', '.sonarcloud.properties',
    'README.md', 'services/java/pekko/jvm/pom.xml', 'compose/utils.yml']) {
    assert.ok(files.has(file), file);
  }
  assert.deepEqual(results.filter(({ changed }) => changed).map(({ filePath }) => filePath), []);
  for (const [file, content] of tracked) assert.equal(readFileSync(resolveRepoPath(file), 'utf8'), content, `check wrote ${file}`);
});

test('complete CLI relays changed env values, detects drift read-only, and is repeatable', (t) => {
  const workspace = temporaryDirectory(t, 'framework-pipeline-');
  const legacyLauncher = 'scripts/sync-framework-versions.mjs';
  const scripts = [
    legacyLauncher,
    'scripts/versions/renovate-framework-sync.mjs',
    'scripts/versions/sync-nextjs-tags.mjs',
    'scripts/versions/sync-framework-versions.mjs',
    'scripts/versions/sync-django-versions.mjs',
    'scripts/versions/sync-java-pom-versions.mjs',
    'scripts/versions/sync-dockerfile-versions.mjs',
    'scripts/versions/sync-go-mod-versions.mjs',
    'scripts/versions/sync-build-img-runs.mjs',
    'scripts/versions/sync-maven-versions.mjs',
    'scripts/versions/image-tags.mjs',
    'scripts/versions/sync-image-tags.mjs',
    'scripts/versions/sync-node-versions.mjs',
    'scripts/versions/sync-java-runtime-versions.mjs',
    'scripts/versions/sync-common.mjs',
    'scripts/versions/docker-cli-version.mjs',
    'scripts/versions/observability-versions.mjs',
    'scripts/versions/sync-pmd-version.mjs',
    'scripts/versions/sync-web-guidance-version.mjs',
    'scripts/versions/django-lock-versions.mjs',
    'scripts/versions/python-lock-relay.mjs',
    'scripts/readmes/render-readmes.mjs',
    'scripts/readmes/render-readmes.manifest.json',
    'scripts/ci/workflow-action-versions.mjs',
    'scripts/ci/codeql-bundle.mjs',
    'scripts/ci/github-release-asset.mjs',
    'scripts/ci/release-lock.mjs',
  ];
  const files = [...new Set([
    'compose/.env', 'utils/nextjs-dash/package.json', ...generatedFrameworkPaths(), ...loadManifestTemplatePaths('scripts/readmes/render-readmes.manifest.json'),
    '.github/workflows/qodana_code_quality.yml', '.github/workflows/pages.yml', '.github/workflows/codeql.yml',
    '.github/actions/upload-artifact/action.yml', '.github/actions/download-artifact/action.yml', '.github/actions/codeql-action/action.yml',
    'utils/orchestrator/Dockerfile', 'compose/obs.yml', '.github/pmd-lock.json', ...scripts,
  ])];
  for (const file of files) {
    const target = path.join(workspace, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(resolveRepoPath(file), target);
  }
  const envPath = path.join(workspace, 'compose/.env');
  const source = readFileSync(envPath, 'utf8')
    .replace(/^JAVA_MAJOR_VERSION:.*$/m, 'JAVA_MAJOR_VERSION: 26')
    .replace(/^JAVA_MINOR_PATCH_VERSION:.*$/m, 'JAVA_MINOR_PATCH_VERSION: 1.2.3.4')
    .replace(/^QUARKUS_VERSION:.*$/m, 'QUARKUS_VERSION: 9.0.1')
    .replace(/^VERTX_VERSION:.*$/m, 'VERTX_VERSION: 9.0.2')
    .replace(/^DROPWIZARD_VERSION:.*$/m, 'DROPWIZARD_VERSION: 9.1.2')
    .replace(/^PEKKO_VERSION:.*$/m, 'PEKKO_VERSION: 9.0.3')
    .replace(/^PEKKO_CORE_VERSION:.*$/m, 'PEKKO_CORE_VERSION: 9.0.4')
    .replace(/^NODE_MAJOR_VERSION:.*$/m, 'NODE_MAJOR_VERSION: 28')
    .replace(/^NODE_MINOR_PATCH_VERSION:.*$/m, 'NODE_MINOR_PATCH_VERSION: 1.2')
    .replace(/^GO_VERSION:.*$/m, 'GO_VERSION: 1.99.0')
    .replace(/^MAVEN_VERSION:.*$/m, 'MAVEN_VERSION: 3.99.1')
    .replace(/^PYTHON_VERSION:.*$/m, 'PYTHON_VERSION: 3.14.99');
  writeFileSync(envPath, source);
  // The CLI launches no compiler here, so the locks must already carry the new Python minor.
  for (const file of compiledLocks) {
    const lock = path.join(workspace, file);
    writeFileSync(lock, readFileSync(lock, 'utf8').replace(/pip-compile with Python \d+\.\d+/, 'pip-compile with Python 3.14'));
  }
  const dashboardManifestPath = path.join(workspace, 'utils/nextjs-dash/package.json');
  const dashboardManifest = JSON.parse(readFileSync(dashboardManifestPath, 'utf8'));
  const dashboardVersions = {};
  for (const [index, [key, section, name]] of dashboardPackageVersions.entries()) {
    dashboardVersions[key] = `99.2.${index}`;
    dashboardManifest[section][name] = dashboardVersions[key];
  }
  const dashboardSource = JSON.stringify(dashboardManifest);
  writeFileSync(dashboardManifestPath, dashboardSource);
  const snapshot = () => files.map((file) => readFileSync(path.join(workspace, file), 'utf8'));
  const before = snapshot();
  const runCli = (script, ...args) => spawnSync(process.execPath, [path.join(workspace, script), ...args], { cwd: workspace, encoding: 'utf8', timeout: 30_000 });
  const run = (...args) => runCli('scripts/versions/sync-framework-versions.mjs', ...args);
  const stale = run('--check');
  assert.equal(stale.status, 1, stale.stderr);
  assert.deepEqual(snapshot(), before);
  const result = runCli(legacyLauncher);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(envPath, 'utf8'), source);
  assert.match(readFileSync(path.join(workspace, 'services/java/spring/jvm/Dockerfile'), 'utf8'), /^ARG MAVEN_RELEASE=3\.99\.1$/m);
  assert.match(readFileSync(path.join(workspace, 'services/java/quarkus/native/.mvn/wrapper/maven-wrapper.properties'), 'utf8'), /apache-maven\/3\.99\.1\/apache-maven-3\.99\.1-bin.zip/);
  assert.match(readFileSync(path.join(workspace, 'utils/orchestrator/Dockerfile'), 'utf8'), /maven:3\.99\.1-eclipse-temurin-26-noble\r?\n/);
  assert.match(readFileSync(path.join(workspace, 'README.md'), 'utf8'), /Maven\s*\| 3\.99\.1/);
  for (const file of ['README.md', 'docs/tools-technologies.md']) {
    const ruffRow = readFileSync(path.join(workspace, file), 'utf8').split('\n').find((line) => line.includes('| Ruff '));
    assert.equal(ruffRow?.split('|')[4].trim(), parseColonEnv(source).RUFF_VERSION, file);
  }
  assert.equal(readFileSync(dashboardManifestPath, 'utf8'), dashboardSource);
  for (const file of ['utils/nextjs-dash/__tests__/app/components/SystemInfo.test.tsx',
    'utils/nextjs-dash/__tests__/lib/runtimeConfig.test.ts', 'utils/nextjs-dash/__tests__/lib/systemInfo.test.ts']) {
    const original = readFileSync(resolveRepoPath(file), 'utf8');
    const updated = readFileSync(path.join(workspace, file), 'utf8');
    assert.equal(updated, original.replace(/(nodejs: 'v|node\/v)\d+\.\d+\.\d+/g,
      (_match, prefix) => `${prefix}28.1.2`), file);
  }
  const dashboardReadme = readFileSync(path.join(workspace, 'utils/nextjs-dash/README.md'), 'utf8');
  assert.match(dashboardReadme, /- Node.js 28\.1\.2/);
  assert.match(dashboardReadme, /\*\*Node.js\*\*: v28\.1\.2/);
  for (const file of ['README.md', 'docs/tools-technologies.md', 'utils/nextjs-dash/README.md']) {
    const content = readFileSync(path.join(workspace, file), 'utf8');
    for (const version of Object.values(dashboardVersions)) assert.ok(content.includes(version), `${file}: ${version}`);
    assert.doesNotMatch(content, /\{\{(?:NEXTJS|REACT|MUI|TYPESCRIPT|VITEST|OXFMT|OXLINT)_VERSION}}/);
  }
  assert.match(readFileSync(path.join(workspace, 'utils/orchestrator/pom.xml'), 'utf8'), /<quarkus.platform.version>9\.0\.1/);
  assert.match(readFileSync(path.join(workspace, 'services/java/quarkus/native/pom.xml'), 'utf8'), /<quarkus.platform.version>9\.0\.1/);
  assert.match(readFileSync(path.join(workspace, '.github/go-tools/go.mod'), 'utf8'), /^go 1\.99\.0/m);
  assert.match(readFileSync(path.join(workspace, '.github/actions/setup-python/action.yml'), 'utf8'), /default: '3\.14\.99'/);
  assert.equal(readFileSync(path.join(workspace, '.sonarcloud.properties'), 'utf8'),
    readFileSync(resolveRepoPath('.sonarcloud.properties'), 'utf8').replace(/^sonar.python.version=.*$/m, 'sonar.python.version=3.14'));
  assert.match(readFileSync(path.join(workspace, 'services/python/django/gunicorn/WSGI/Dockerfile'), 'utf8'), /ARG PYTHON_VERSION=3\.14\.99/);
  assert.match(readFileSync(path.join(workspace, 'services/README.md'), 'utf8'), /9\.0\.1/);
  const vertxReadme = readFileSync(path.join(workspace, 'services/java/vertx/jvm/README.md'), 'utf8');
  assert.match(vertxReadme, /Eclipse Vert\.x 9\.0\.2 on Java/);
  assert.match(vertxReadme, /--build-arg VERTX_VERSION=9\.0\.2/);
  assert.doesNotMatch(vertxReadme, /\{\{VERTX_VERSION}}/);
  const dropwizardReadme = readFileSync(path.join(workspace, 'services/java/dropwizard/jvm/README.md'), 'utf8');
  assert.match(dropwizardReadme, /--build-arg DROPWIZARD_VERSION=9\.1\.2/);
  assert.match(dropwizardReadme, /dropwizard-jvm:9\.1\.2-java26/);
  assert.doesNotMatch(readFileSync(path.join(workspace, 'README.md'), 'utf8'), /Eclipse Temurin 26\.1\.2\.3\.4/);
  const pekkoPom = readFileSync(path.join(workspace, 'services/java/pekko/jvm/pom.xml'), 'utf8');
  assert.match(pekkoPom, /<pekko.version>9\.0\.3<\/pekko.version>/);
  assert.match(pekkoPom, /<pekko.core.version>9\.0\.4<\/pekko.core.version>/);
  const pekkoDockerfile = readFileSync(path.join(workspace, 'services/java/pekko/jvm/Dockerfile'), 'utf8');
  assert.match(pekkoDockerfile, /ARG PEKKO_VERSION=9\.0\.3/);
  assert.match(pekkoDockerfile, /ARG PEKKO_CORE_VERSION=9\.0\.4/);
  const pekkoBuild = readFileSync(path.join(workspace, '.run/[build-img] Pekko JVM.run.xml'), 'utf8');
  assert.match(pekkoBuild, /name="imageTag" value="pekko-jvm:9\.0\.3-java26"/);
  assert.match(pekkoBuild, /name="name" value="PEKKO_CORE_VERSION"\s*\/>\s*<option name="value" value="9\.0\.4"/);
  for (const file of ['README.md', 'docs/benchmarking.md', 'docs/tools-technologies.md', 'services/java/pekko/jvm/README.md']) {
    const content = readFileSync(path.join(workspace, file), 'utf8');
    assert.match(content, /Pekko HTTP[^\r\n]*9\.0\.3/, file);
    assert.match(content, /Pekko Core 9\.0\.4/, file);
    assert.doesNotMatch(content, /\{\{PEKKO(?:_CORE)?_VERSION}}/, file);
  }
  for (const file of ['services/java/spring/native/netty/pom.xml', 'utils/orchestrator/pom.xml']) {
    assert.match(readFileSync(path.join(workspace, file), 'utf8'), /<maven.compiler.release>26<\/maven.compiler.release>/);
  }
  const nativeDocker = readFileSync(path.join(workspace, 'services/java/quarkus/native/Dockerfile'), 'utf8');
  assert.match(nativeDocker, /^ARG JAVA_RELEASE=26$/m);
  assert.match(nativeDocker, /^ARG JAVA_MINOR_RELEASE=\.1\.2\.3\.4$/m);
  assert.match(readFileSync(path.join(workspace, 'README.md'), 'utf8'), /Java-26-ED8B00/);
  assert.match(readFileSync(path.join(workspace, 'docs/index.html'), 'utf8'), /native-image:26\.1\.2\.3\.4-ol9/);
  // Workflows inherit the CI JDK from the setup-java composite default.
  assert.match(readFileSync(path.join(workspace, '.github/actions/setup-java/action.yml'), 'utf8'), /\n {2}java-version:\r?\n(?: {4}.*\r?\n)*? {4}default: '26'/);
  assert.doesNotMatch(readFileSync(path.join(workspace, '.github/workflows/codeql.yml'), 'utf8'), /java-version:/);
  assert.match(readFileSync(path.join(workspace, 'qodana.yaml'), 'utf8'), /projectJDK: "26"/);
  assert.match(readFileSync(path.join(workspace, '.idea/misc.xml'), 'utf8'), /languageLevel="JDK_26"/);
  assert.match(readFileSync(path.join(workspace, 'services/java/helidon/mp/native/pom.xml'), 'utf8'), /<graalvm.version>26\.1\.2\.3\.4<\/graalvm.version>/);
  assert.match(readFileSync(path.join(workspace, 'utils/nextjs-dash/Dockerfile'), 'utf8'), /node:28\.1\.2-alpine/);
  assert.match(readFileSync(path.join(workspace, '.github/actions/setup-nextjs/action.yml'), 'utf8'), /default: '28\.1\.2'/);
  const nextVersion = JSON.parse(readFileSync(path.join(workspace, 'utils/nextjs-dash/package.json'), 'utf8')).dependencies.next;
  const djangoVersion = parseColonEnv(source).DJANGO_VERSION;
  assert.ok(readFileSync(path.join(workspace, 'compose/utils.yml'), 'utf8').includes(`nextjs-dash:${nextVersion}-node28`));
  assert.ok(readFileSync(path.join(workspace, 'compose/docker-compose.yml'), 'utf8').includes(`django-platform:${djangoVersion}-python3.14`));
  const generated = snapshot();
  assert.equal(run('--check').status, 0);
  const repeat = run();
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stdout, /0 updated/);
  assert.deepEqual(snapshot(), generated);

  // An action-only bump invalidates the rendered guide without changing any runtime or package pins.
  const uploadAction = path.join(workspace, '.github/actions/upload-artifact/action.yml');
  const uploadSource = readFileSync(uploadAction, 'utf8');
  writeFileSync(uploadAction, uploadSource.replace(/(uses: actions\/upload-artifact@)[a-f0-9]{40} # v[^\s;]+/,
    (_match, prefix) => `${prefix}${'a'.repeat(40)} # v99.7.1`));
  const pages = path.join(workspace, '.github/workflows/pages.yml');
  const pagesSource = readFileSync(pages, 'utf8');
  writeFileSync(pages, pagesSource.replaceAll('./.github/actions/download-artifact',
    `actions/download-artifact@${'b'.repeat(40)} # v99.8.2`));
  const codeqlAction = path.join(workspace, '.github/actions/codeql-action/action.yml');
  const codeqlSource = readFileSync(codeqlAction, 'utf8');
  const codeqlSha = 'c'.repeat(40);
  writeFileSync(codeqlAction, codeqlSource.replace(/(uses: github\/codeql-action\/[a-z-]+@)[a-f0-9]{40} # v[^\s;]+/g,
    (_match, prefix) => `${prefix}${codeqlSha} # v99.9.3`));
  const beforeActionRender = snapshot();
  const actionDrift = run('--check');
  assert.equal(actionDrift.status, 1, actionDrift.stderr);
  assert.match(actionDrift.stderr, /Generated file is out of date: .*LINTING_AND_CODE_QUALITY\.md/);
  assert.deepEqual(snapshot(), beforeActionRender);
  const render = spawnSync(process.execPath, [path.join(workspace, 'scripts/readmes/render-readmes.mjs'), 'docs/LINTING_AND_CODE_QUALITY.template.md'],
    { cwd: workspace, encoding: 'utf8', timeout: 30_000 });
  assert.equal(render.status, 0, render.stderr);
  const guide = readFileSync(path.join(workspace, 'docs/LINTING_AND_CODE_QUALITY.md'), 'utf8');
  assert.equal(guide.split('actions/upload-artifact@v99.7.1').length - 1, 2);
  assert.ok(guide.includes('actions/download-artifact@v99.8.2'));
  assert.ok(guide.includes(`github/codeql-action@${codeqlSha}\` (v99.9.3)`));
  assert.equal(run('--check').status, 0);

  // Exercise the dependency upgrade generator used by the trusted npm relay.
  const manifestPath = path.join(workspace, 'utils/nextjs-dash/package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.dependencies.next = '99.1.2';
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const nextRun = (...args) => spawnSync(process.execPath,
    [path.join(workspace, 'scripts/versions/sync-nextjs-tags.mjs'), ...args],
    { cwd: workspace, encoding: 'utf8', timeout: 30_000 });
  assert.equal(nextRun('--check').status, 1);
  const nextResult = nextRun();
  assert.equal(nextResult.status, 0, nextResult.stderr);
  const ideFiles = files.filter((file) => file.startsWith('.run/')
    && readFileSync(path.join(workspace, file), 'utf8').includes('nextjs-dash:'));
  assert.ok(ideFiles.length > 0);
  for (const file of ['compose/utils.yml', ...ideFiles, 'utils/nextjs-dash/README.md']) {
    assert.match(readFileSync(path.join(workspace, file), 'utf8'), /nextjs-dash:99\.1\.2-node28/, file);
  }
  const nextSnapshot = snapshot();
  assert.equal(nextRun('--check').status, 0);
  assert.equal(nextRun().status, 0);
  assert.deepEqual(snapshot(), nextSnapshot);

  // Exercise trusted proposal preparation in the isolated copy, then the same
  // generator/check commands as the workflow. GitHub and npm are synthetic;
  // their credential, request and full-lock safeguards have dedicated tests.
  async function prepareReactUpdate() {
    const assert = (await import('node:assert/strict')).default;
    const childProcess = (await import('node:child_process')).default;
    const { readFileSync, writeFileSync } = await import('node:fs');
    const { prepare, gitBlobSha } = await import('./scripts/versions/renovate-framework-sync.mjs');
    const manifestPath = 'utils/nextjs-dash/package.json';
    const lockPath = 'utils/nextjs-dash/package-lock.json';
    const original = JSON.parse(readFileSync(manifestPath, 'utf8'));
    // npm is mocked independently of the runner's installed npm version.
    delete original.packageManager;
    const proposed = structuredClone(original);
    proposed.dependencies.react = '99.3.4';
    const baseLock = readFileSync(lockPath, 'utf8');
    const expectedLock = JSON.parse(baseLock);
    expectedLock.packages[''].dependencies = proposed.dependencies;
    expectedLock.packages[''].devDependencies = proposed.devDependencies;
    const blobs = new Map();
    const tree = (manifest, lock) => ['compose/.env', manifestPath, lockPath].map((file) => {
      const content = file === manifestPath ? JSON.stringify(manifest)
        : file === lockPath ? lock : readFileSync(file, 'utf8');
      const sha = gitBlobSha(content);
      blobs.set(sha, content);
      return { path: file, type: 'blob', mode: '100644', sha };
    });
    const baseTree = tree(original, baseLock);
    const headTree = tree(proposed, JSON.stringify(expectedLock));
    const baseSha = 'a'.repeat(40);
    const headSha = 'b'.repeat(40);
    const baseTreeSha = 'c'.repeat(40);
    const headTreeSha = 'd'.repeat(40);
    globalThis.fetch = async (url, options) => {
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      let body;
      const root = 'https://api.github.com/repos/owner/repo/';
      if (url === `${root}pulls/424`) body = {
        state: 'open', user: { login: 'renovate[bot]' },
        base: { sha: baseSha, repo: { full_name: 'owner/repo' } },
        head: { sha: headSha, ref: 'renovate/react', repo: { full_name: 'owner/repo' } },
      };
      else if (url === `${root}git/commits/${baseSha}`) body = { tree: { sha: baseTreeSha } };
      else if (url === `${root}git/commits/${headSha}`) body = { tree: { sha: headTreeSha } };
      else if (url === `${root}git/trees/${baseTreeSha}?recursive=1`) body = { tree: baseTree };
      else if (url === `${root}git/trees/${headTreeSha}?recursive=1`) body = { tree: headTree };
      else {
        const content = blobs.get(url.slice(`${root}git/blobs/`.length));
        assert.ok(content, url);
        body = { encoding: 'base64', content: Buffer.from(content).toString('base64') };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
    childProcess.spawnSync = (_executable, _args, options) => {
      assert.equal(readFileSync(`${options.cwd}/package-lock.json`, 'utf8'), baseLock);
      assert.deepEqual(JSON.parse(readFileSync(`${options.cwd}/package.json`, 'utf8')), proposed);
      writeFileSync(`${options.cwd}/package-lock.json`, JSON.stringify(expectedLock));
      return { status: 0 };
    };
    await prepare({ number: 424, pull_request: { base: { sha: baseSha } } }, 'synthetic-test-token', 'nextjs');
    const state = JSON.parse(readFileSync(`${process.env.RUNNER_TEMP}/renovate-framework-sync.json`, 'utf8'));
    assert.deepEqual(state.changed, ['REACT_VERSION']);
    assert.match(readFileSync(process.env.GITHUB_OUTPUT, 'utf8'), /changed=true/);
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).dependencies.next, original.dependencies.next);
  }
  copyFileSync(resolveRepoPath('utils/nextjs-dash/package-lock.json'), path.join(workspace, 'utils/nextjs-dash/package-lock.json'));
  const prepared = spawnSync(process.execPath, ['--input-type=module', '-e', `(${prepareReactUpdate.toString()})()`], {
    cwd: workspace, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, GITHUB_REPOSITORY: 'owner/repo', RUNNER_TEMP: workspace, GITHUB_OUTPUT: path.join(workspace, 'relay-output') },
  });
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.equal(nextRun('--check').status, 1, 'React-only proposal must cause documentation drift');
  const regenerated = nextRun();
  assert.equal(regenerated.status, 0, regenerated.stderr);
  for (const file of ['README.md', 'docs/TESTING.md', 'utils/nextjs-dash/README.md']) {
    assert.ok(readFileSync(path.join(workspace, file), 'utf8').includes('99.3.4'), file);
  }
  assert.equal(run('--check').status, 0, 'Full consistency check must pass after the npm relay');
  assert.equal(readFileSync(path.join(workspace, 'compose/utils.yml'), 'utf8'), nextSnapshot[files.indexOf('compose/utils.yml')]);

});

