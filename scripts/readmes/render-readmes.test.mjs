import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { deriveOutputPath, loadManifestTemplatePaths, parseColonEnv, realignMarkdownTables, renderReadme, renderTemplate, renderTemplates, resolveTemplatePaths } from './render-readmes.mjs';
import { workflowActionTemplateVariables } from '../ci/workflow-action-versions.mjs';
import { djangoAsgiLock, djangoLockTemplateVariables, readLockedPackageVersion } from '../versions/django-lock-versions.mjs';
import { imageTemplateVariables } from '../versions/image-tags.mjs';
import { dockerCliDockerfile, dockerCliTemplateVariables, dockerCliVersionKey, validateDockerCliChange } from '../versions/docker-cli-version.mjs';
import { observabilityCompose, observabilityTemplateVariables, validateObservabilityChange } from '../versions/observability-versions.mjs';

test('workflow action template variables require consistent, annotated SHA pins', () => {
  const workflow = '.github/workflows/pages.yml';
  const wrapper = '.github/actions/download-artifact/action.yml';
  const sha = 'a'.repeat(40);
  const sources = new Map([
    [workflow, '      # uses: actions/download-artifact@v1\r\n      - uses: "./.github/actions/download-artifact" \t\r\n'],
    [wrapper, `    - uses: 'actions/download-artifact@${sha}' # v8.7.6-rc.1; release note \t\r\n`],
  ]);
  const load = () => workflowActionTemplateVariables(new Set(['PAGES_DOWNLOAD_ARTIFACT_VERSION']), (file) => {
    assert.ok(sources.has(file), file);
    return sources.get(file);
  });

  assert.deepEqual(load(), { PAGES_DOWNLOAD_ARTIFACT_VERSION: 'v8.7.6-rc.1' });
  sources.set(wrapper, `    - uses: actions/download-artifact@${sha}\n`);
  assert.throws(load, /Expected a SHA pin and version comment/);
  sources.set(wrapper, `    - uses: actions/download-artifact@${sha} # v8.7.6\n`);
  sources.set(workflow, `      - uses: actions/download-artifact@${sha} # v8.7.7\n${sources.get(workflow)}`);
  assert.throws(load, /Conflicting download-artifact pins for \.github\/workflows\/pages\.yml/);
  sources.set(workflow, '# uses: ./.github/actions/download-artifact\n');
  assert.throws(load, /Missing download-artifact in \.github\/workflows\/pages\.yml/);
});

test('Observability versions are read only from the compose/obs.yml image pins', () => {
  const sha = 'a'.repeat(64);
  const pins = (alloy = 'v1.10.2', tempo = '3.1.1') => [
    'services:', '  alloy:', `    image: grafana/alloy:${alloy}`, '  grafana:', '    image: grafana/grafana:13.3.1',
    '  loki:', `    image: grafana/loki:3.7.10@sha256:${sha}`, '  mimir:', '    image: grafana/mimir:3.2.6',
    '  pyroscope:', '    image: grafana/pyroscope:2.4.4', '  tempo:', `    image: grafana/tempo:${tempo}`, '',
  ].join('\r\n');
  let compose = pins();
  const load = (keys = new Set(['TEMPO_VERSION'])) => observabilityTemplateVariables(keys, (file) => {
    assert.equal(file, observabilityCompose);
    return compose;
  });
  assert.deepEqual(load(new Set(['GO_VERSION'])), {});
  assert.deepEqual(load(), {
    GRAFANA_VERSION: '13.3.1', LOKI_VERSION: '3.7.10', TEMPO_VERSION: '3.1.1',
    MIMIR_VERSION: '3.2.6', PYROSCOPE_VERSION: '2.4.4', ALLOY_VERSION: '1.10.2',
  });
  for (const invalid of [pins('latest'), pins('v1.10.2', '3.2.0-rc.1'), `${pins()}    image: grafana/tempo:3.1.2\n`, '']) {
    compose = invalid;
    assert.throws(load, /Expected one stable grafana\//);
  }
  const base = pins();
  assert.deepEqual(validateObservabilityChange(base, base.replace(sha, 'b'.repeat(64))), []);
  assert.deepEqual(validateObservabilityChange(base, base.replace('grafana/grafana:13.3.1', `grafana/grafana:13.3.1@sha256:${sha}`)), []);
  assert.deepEqual(validateObservabilityChange(base, pins('v1.10.3', '3.2.0')), ['TEMPO_VERSION', 'ALLOY_VERSION']);
  assert.throws(() => validateObservabilityChange(base, pins('1.10.3')), /only observability image versions/);
  assert.throws(() => validateObservabilityChange(base, pins('v1.10.3').replace('  mimir:', '  mimir2:')), /only observability image versions/);
});

test('Docker CLI version is read only from the orchestrator image pin', () => {
  const sha = 'a'.repeat(64);
  let dockerfile = `ARG IMAGE_BUILDER=maven:3\r\nARG IMAGE_DOCKER_CLI=docker:29.10.0-cli-alpine3.24@sha256:${sha}\r\n`;
  const load = (keys = new Set([dockerCliVersionKey])) => dockerCliTemplateVariables(keys, (file) => {
    assert.equal(file, dockerCliDockerfile);
    return dockerfile;
  });
  assert.deepEqual(load(new Set(['GO_VERSION'])), {});
  assert.deepEqual(load(), { DOCKER_CLI_VERSION: '29.10.0' });
  dockerfile = `ARG IMAGE_DOCKER_CLI=docker:30.0.1-cli@sha256:${sha}\n`;
  assert.deepEqual(load(), { DOCKER_CLI_VERSION: '30.0.1' });
  for (const invalid of ['ARG IMAGE_DOCKER_CLI=docker:30.0.1-cli\n', `ARG IMAGE_DOCKER_CLI=docker:latest@sha256:${sha}\n`,
    `${dockerfile}${dockerfile}`, '']) {
    dockerfile = invalid;
    assert.throws(load, /Expected one digest-pinned stable docker/);
  }
  const base = `FROM x\nARG IMAGE_DOCKER_CLI=docker:29.10.0-cli@sha256:${sha}\nRUN true\n`;
  assert.equal(validateDockerCliChange(base, base.replace(sha, 'b'.repeat(64))), false);
  assert.equal(validateDockerCliChange(base, base.replace('29.10.0', '29.11.0').replace(sha, 'b'.repeat(64))), true);
  assert.throws(() => validateDockerCliChange(base, base.replace('29.10.0', '29.11.0').replace('true', 'false')), /only the Docker CLI image/);

  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  for (const file of loadManifestTemplatePaths('scripts/readmes/render-readmes.manifest.json')) {
    const content = readFileSync(path.join(repoRoot, file), 'utf8');
    assert.doesNotMatch(content, /Docker CLI[^\r\n]*\|\s*\d+\.\d+\.\d+\s*\|/, file);
  }
});

test('cachetools and Gunicorn doc versions are read from the ASGI runtime lock', () => {
  let lock = '#\r\ncachetools==8.0.3\r\n    # via -r requirements.in\r\nGunicorn==27.0.1 \\\r\n    --hash=sha256:abc\r\n';
  const load = (keys, variables) => djangoLockTemplateVariables(new Set(keys), (file) => {
    assert.equal(file, djangoAsgiLock);
    return lock;
  }, variables);
  assert.deepEqual(load(['GO_VERSION']), {});
  assert.deepEqual(load(['CACHETOOLS_VERSION']), { CACHETOOLS_VERSION: '8.0.3' });
  assert.deepEqual(load(['CACHETOOLS_VERSION', 'GUNICORN_VERSION'], { GUNICORN_VERSION: '27.0.1' }),
    { CACHETOOLS_VERSION: '8.0.3', GUNICORN_VERSION: '27.0.1' });
  assert.throws(() => load(['GUNICORN_VERSION'], { GUNICORN_VERSION: '28.0.0' }), /differs from locked gunicorn 27\.0\.1/);
  assert.equal(readLockedPackageVersion('cachetools-extra==1.0.0\ncachetools==9.1.0\n', 'cachetools'), '9.1.0');
  for (const invalid of ['', 'cachetools>=8.0.0\n', 'cachetools==8.0.0rc1\n', 'cachetools==8.0.1\ncachetools==8.0.2\n']) {
    lock = invalid;
    assert.throws(() => load(['CACHETOOLS_VERSION']), /Expected one stable exact cachetools==X\.Y\.Z pin/);
  }

  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const real = readFileSync(path.join(repoRoot, djangoAsgiLock), 'utf8');
  const env = parseColonEnv(readFileSync(path.join(repoRoot, 'compose/.env'), 'utf8'));
  for (const file of ['README.template.md', 'docs/tools-technologies.template.md']) {
    const content = readFileSync(path.join(repoRoot, file), 'utf8');
    assert.match(content, /\| cachetools +\| \{\{CACHETOOLS_VERSION}} +\|/, file);
    assert.match(content, /\| Gunicorn +\| \{\{GUNICORN_VERSION}} +\|/, file);
    const rendered = renderReadme(content, imageTemplateVariables(env), (source) => readFileSync(path.join(repoRoot, source), 'utf8'));
    assert.ok(rendered.includes(readLockedPackageVersion(real, 'cachetools')), file);
    assert.doesNotMatch(rendered, /\{\{(?:CACHETOOLS|GUNICORN)_VERSION}}/, file);
  }
});

test('README workflow badges link to current workflows with matching names', () => {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const source = readFileSync(path.join(repoRoot, 'README.template.md'), 'utf8');
  const prefix = 'https://github.com/George-C-Odes/Observability-Benchmarking/actions/workflows/';
  const badges = [...source.matchAll(/\[!\[([^\]]+)]\(([^)]+)\)]\(([^)]+)\)/g)]
    .filter(([, , image]) => image.startsWith(prefix));
  assert.ok(badges.length > 0);
  for (const [, label, image, target] of badges) {
    assert.ok(target.startsWith(prefix), label);
    const workflow = target.slice(prefix.length);
    assert.equal(new URL(image).pathname, `${new URL(target).pathname}/badge.svg`, label);
    // GitHub manages this built-in Pages workflow outside the repository.
    if (workflow === 'pages/pages-build-deployment') {
      assert.equal(label, 'pages-build-deployment');
      continue;
    }
    assert.match(workflow, /^[a-z0-9_-]+\.yml$/, label);
    const content = readFileSync(path.join(repoRoot, '.github/workflows', workflow), 'utf8');
    const name = /^name: (.+)\r?$/m.exec(content)?.[1];
    assert.ok([label, `'${label}'`, `"${label}"`].includes(name), workflow);
  }
});

test('documented Gunicorn versions follow the env pin across all registered templates', () => {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const variables = parseColonEnv(readFileSync(path.join(repoRoot, 'compose/.env'), 'utf8'));
  const templates = loadManifestTemplatePaths('scripts/readmes/render-readmes.manifest.json');
  const versionedDocs = [
    'README.template.md', 'docs/benchmarking.template.md', 'docs/tools-technologies.template.md',
    'services/python/django/README.template.md',
    'services/python/django/gunicorn/ASGI/README.template.md',
    'services/python/django/gunicorn/WSGI/README.template.md',
  ];
  for (const file of templates) {
    const content = readFileSync(path.join(repoRoot, file), 'utf8');
    assert.doesNotMatch(content, /Gunicorn[^\r\n]*\b\d+\.\d+\.\d+\b/, file);
    if (!versionedDocs.includes(file)) continue;
    const lines = content.split(/\r?\n/).filter((line) => line.includes('{{GUNICORN_VERSION}}'));
    assert.ok(lines.length > 0, file);
    for (const version of [variables.GUNICORN_VERSION, '28.9.3']) {
      for (const line of lines) {
        const rendered = renderTemplate(line, { ...variables, GUNICORN_VERSION: version });
        assert.ok(rendered.includes(version), file);
        assert.doesNotMatch(rendered, /\{\{GUNICORN_VERSION}}/, file);
      }
    }
  }
});

function testParseColonEnv() {
  const env = parseColonEnv(`
# Commented values must be ignored
#SPRING_BOOT_VERSION: 3.5.16
HOST_REPO: C:\\Users\\example\\repo
SPRING_BOOT_VERSION: 4.2.0
IMAGE_TAG: ghcr.io/acme/app:1.2.3
`);

  assert.equal(env.HOST_REPO, 'C:\\Users\\example\\repo');
  assert.equal(env.SPRING_BOOT_VERSION, '4.2.0');
  assert.equal(env.IMAGE_TAG, 'ghcr.io/acme/app:1.2.3');
  assert.equal(env['#SPRING_BOOT_VERSION'], undefined);
}

function testRenderTemplate() {
  const rendered = renderTemplate('Spring {{SPRING_BOOT_VERSION}} / Go {{GO_VERSION}}', {
    SPRING_BOOT_VERSION: '4.2.0',
    GO_VERSION: '1.27.3',
  });

  assert.equal(rendered, 'Spring 4.2.0 / Go 1.27.3');

  const githubActionsSnippet = renderTemplate('Build ${{ matrix.service.name }} with {{GO_VERSION}}', {
    GO_VERSION: '1.27.3',
  });

  assert.equal(githubActionsSnippet, 'Build ${{ matrix.service.name }} with 1.27.3');

  const jekyllSnippet = renderTemplate("Image {{ '/images/foo.png' | relative_url }} with {{GO_VERSION}}", {
    GO_VERSION: '1.27.3',
  });

  assert.equal(jekyllSnippet, "Image {{ '/images/foo.png' | relative_url }} with 1.27.3");

  assert.throws(
    () => renderTemplate('Missing {{QUARKUS_VERSION}}', { SPRING_BOOT_VERSION: '4.2.0' }),
    /Missing value for placeholder \{\{QUARKUS_VERSION}}/,
  );
}

function testDeriveOutputPath() {
  assert.equal(
    deriveOutputPath(path.join('services', 'README.template.md')),
    path.join('services', 'README.md'),
  );

  assert.throws(
    () => deriveOutputPath(path.join('services', 'README.md')),
    /Template path must end with '.template\.md'/,
  );
}

function testLoadManifestTemplatePaths() {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'render-readmes-manifest-'));

  try {
    const manifestPath = path.join(tempDir, 'render-readmes.manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ defaultTemplatePaths: ['README.template.md', 'docs/TESTING.template.md'] }, null, 2), 'utf8');

    assert.deepEqual(loadManifestTemplatePaths(manifestPath), ['README.template.md', 'docs/TESTING.template.md']);

    writeFileSync(manifestPath, JSON.stringify({ defaultTemplatePaths: [] }, null, 2), 'utf8');
    assert.throws(
      () => loadManifestTemplatePaths(manifestPath),
      /Manifest does not define any default template paths/,
    );

    writeFileSync(manifestPath, JSON.stringify({ defaultTemplatePaths: [''] }, null, 2), 'utf8');
    assert.throws(
      () => loadManifestTemplatePaths(manifestPath),
      /Manifest contains an invalid template path entry/,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function testResolveTemplatePaths() {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'render-readmes-resolve-'));

  try {
    const manifestPath = path.join(tempDir, 'render-readmes.manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ defaultTemplatePaths: ['README.template.md', 'services/README.template.md'] }, null, 2), 'utf8');

    assert.deepEqual(
      resolveTemplatePaths({ templatePaths: [], manifestPath }),
      ['README.template.md', 'services/README.template.md'],
    );

    assert.deepEqual(
      resolveTemplatePaths({ templatePaths: ['docs/README.template.md'], manifestPath }),
      ['docs/README.template.md'],
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function testGeneratedOutputRoundTrip() {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'render-readmes-'));

  try {
    const templatePath = path.join(tempDir, 'README.template.md');
    const outputPath = path.join(tempDir, 'README.md');

    writeFileSync(templatePath, 'Version {{SPRING_BOOT_VERSION}}', 'utf8');
    writeFileSync(outputPath, 'Version 4.2.0', 'utf8');

    const rendered = renderTemplate(readFileSync(templatePath, 'utf8'), {
      SPRING_BOOT_VERSION: '4.2.0',
    });

    assert.equal(rendered, readFileSync(outputPath, 'utf8'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function testRenderTemplatesResolvesRelativeEnvPath() {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const repoTempDir = mkdtempSync(path.join(repoRoot, 'scripts', '__tmp_render_readmes_tests-'));
  const envPath = path.join(repoTempDir, '.env');
  const templatePath = path.join(repoTempDir, 'relative-env.template.md');
  const outputPath = path.join(repoTempDir, 'relative-env.md');
  const options = {
    envPath: path.relative(repoRoot, envPath),
    templatePaths: [path.relative(repoRoot, templatePath)],
  };

  try {
    // Keep fixture releases independent of Renovate-managed compose/.env pins.
    writeFileSync(envPath, 'SPRING_BOOT_VERSION: 9.8.7\nQUARKUS_VERSION: 8.7.6.5\n', 'utf8');
    writeFileSync(templatePath, 'Spring {{SPRING_BOOT_VERSION}} / Quarkus {{QUARKUS_VERSION}}', 'utf8');

    const results = renderTemplates(options);

    assert.equal(results.length, 1);
    assert.equal(readFileSync(outputPath, 'utf8'), 'Spring 9.8.7 / Quarkus 8.7.6.5');
    assert.doesNotThrow(() => renderTemplates({ ...options, check: true }));

    // An env-only upgrade must invalidate the output until it is regenerated.
    writeFileSync(envPath, 'SPRING_BOOT_VERSION: 9.8.8\nQUARKUS_VERSION: 8.7.6.6\n', 'utf8');
    assert.throws(
      () => renderTemplates({ ...options, check: true }),
      /Generated file is out of date/,
    );
    assert.equal(readFileSync(outputPath, 'utf8'), 'Spring 9.8.7 / Quarkus 8.7.6.5');
    renderTemplates(options);
    assert.equal(readFileSync(outputPath, 'utf8'), 'Spring 9.8.8 / Quarkus 8.7.6.6');
    assert.doesNotThrow(() => renderTemplates({ ...options, check: true }));
  } finally {
    rmSync(repoTempDir, { recursive: true, force: true });
  }
}

function testRealignMarkdownTables() {
  // Simulates what happens when template placeholders of different lengths
  // are replaced with shorter values, leaving ragged columns.
  const ragged = [
    '| Name   | Version                 | Notes        |',
    '|--------|-------------------------|--------------|',
    '| Spring | 4.2.0 | Main framework |',
    '| Go     | 1.27.3          | Alt runtime    |',
    '| Node   | 26.13.0                  | Frontend       |',
  ].join('\n');

  const aligned = realignMarkdownTables(ragged);

  const expected = [
    '| Name   | Version | Notes          |',
    '|--------|---------|----------------|',
    '| Spring | 4.2.0   | Main framework |',
    '| Go     | 1.27.3  | Alt runtime    |',
    '| Node   | 26.13.0 | Frontend       |',
  ].join('\n');

  assert.equal(aligned, expected);

  // Non-table content must be left untouched.
  const prose = 'Hello {{SPRING_BOOT_VERSION}} world';
  assert.equal(realignMarkdownTables(prose), prose);

  // Table with alignment markers (:---:) must be preserved.
  const centered = [
    '| A   | B     |',
    '|:---:|------:|',
    '| x   | longvalue |',
  ].join('\n');

  const centeredAligned = realignMarkdownTables(centered);
  const centeredExpected = [
    '| A |         B |',
    '|:-:|----------:|',
    '| x | longvalue |',
  ].join('\n');

  assert.equal(centeredAligned, centeredExpected);

  // Table with right-aligned column must right-pad values.
  const rightAligned = [
    '| Metric | Minimum |',
    '|--------|--------:|',
    '| Line   |     15% |',
    '| Branch |     10% |',
  ].join('\n');

  const rightAlignedResult = realignMarkdownTables(rightAligned);
  const rightAlignedExpected = [
    '| Metric | Minimum |',
    '|--------|--------:|',
    '| Line   |     15% |',
    '| Branch |     10% |',
  ].join('\n');

  assert.equal(rightAlignedResult, rightAlignedExpected);

  // Emoji occupy two display columns even though JavaScript string length
  // counts each of these symbols as one UTF-16 code unit.
  const emoji = [
    '| Component | Result          |',
    '|-----------|-----------------|',
    '| Quarkus   | ✅ 18 tests     |',
    '| Gate      | Hard-fails ❌   |',
    '| **Total** | **377 tests**   |',
  ].join('\n');

  const emojiAligned = realignMarkdownTables(emoji);
  const emojiExpected = [
    '| Component | Result        |',
    '|-----------|---------------|',
    '| Quarkus   | ✅ 18 tests   |',
    '| Gate      | Hard-fails ❌ |',
    '| **Total** | **377 tests** |',
  ].join('\n');

  assert.equal(emojiAligned, emojiExpected);
}

test('parses colon-delimited environment values', testParseColonEnv);
test('renders placeholders and preserves other template syntax', testRenderTemplate);
test('derives output paths from template paths', testDeriveOutputPath);
test('loads and validates manifest template paths', testLoadManifestTemplatePaths);
test('resolves explicit and default template paths', testResolveTemplatePaths);
test('generated output matches the rendered template', testGeneratedOutputRoundTrip);
test('renders templates with a relative environment path', testRenderTemplatesResolvesRelativeEnvPath);
test('realigns Markdown tables and preserves alignment markers', testRealignMarkdownTables);
