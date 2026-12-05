import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { decide, generatedReason, renderedOutputs, repoRelative } from './guard-generated.mjs';

const hook = fileURLToPath(new URL('./guard-generated.mjs', import.meta.url));
const root = path.resolve(path.dirname(hook), '../..');

function runHook(event) {
  return spawnSync(process.execPath, [hook], { input: typeof event === 'string' ? event : JSON.stringify(event), encoding: 'utf8' });
}

test('every manifest output is blocked and points at its template', () => {
  const outputs = renderedOutputs(root);
  assert.ok(outputs.size > 0);
  for (const [output, template] of outputs) {
    assert.match(generatedReason(output, outputs), /Edit the template/, output);
    assert.ok(generatedReason(output, outputs).includes(template), output);
    assert.equal(generatedReason(template, outputs), undefined, template);
  }
});

test('APM deployments and the lockfile are blocked; sources and shared settings are not', () => {
  const outputs = new Map();
  for (const file of ['.claude/skills/x/SKILL.md', '.agents/rules/x.md', '.cursor/rules/x.mdc', '.github/instructions/x.instructions.md', 'apm.lock.yaml', 'docs/_site/index.html']) {
    assert.ok(generatedReason(file, outputs), file);
  }
  for (const file of ['.apm/skills/x/SKILL.md', '.claude/settings.json', '.cursor/environment.json', '.github/copilot-instructions.md', '.github/workflows/x.yml', '.github/workflows/copilot-setup-steps.yml', 'AGENTS.md', 'apm.yml']) {
    assert.equal(generatedReason(file, outputs), undefined, file);
  }
});

test('paths are resolved against the repository and outside paths are ignored', () => {
  assert.equal(repoRelative(path.join(root, 'README.md'), root), 'README.md');
  assert.equal(repoRelative('README.md', root), 'README.md');
  assert.equal(repoRelative(path.join(root, '..', 'elsewhere', 'README.md'), root), undefined);
  assert.equal(repoRelative('', root), undefined);
  assert.equal(repoRelative(undefined, root), undefined);
  assert.match(decide({ tool_input: { file_path: path.join(root, 'README.md') } }, root), /README\.template\.md/);
  assert.equal(decide({ tool_input: { file_path: path.join(root, 'README.template.md') } }, root), undefined);
});

test('the hook process blocks with exit 2 and allows everything else with exit 0', () => {
  const blocked = runHook({ tool_name: 'Edit', tool_input: { file_path: path.join(root, 'README.md') } });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /Blocked: README\.md is rendered from README\.template\.md/);
  assert.equal(runHook({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'README.template.md') } }).status, 0);
  assert.equal(runHook({ tool_name: 'Edit', tool_input: {} }).status, 0);
  const malformed = runHook('not json');
  assert.equal(malformed.status, 0);
  assert.match(malformed.stderr, /skipped/);
});
