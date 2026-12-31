import assert from 'node:assert/strict';
import test from 'node:test';
import { formatJvmModules, jvmModules, modules } from './java-modules.mjs';

const inventory = (entries) => ({ modules: Object.fromEntries(entries) });
const java = (path) => ({ format: 'java', path });

test('selects only JVM modules from the coverage inventory', () => {
  assert.deepEqual(jvmModules(inventory([
    ['spring-tomcat', java('services/java/spring/jvm/tomcat')],
    ['go-enhanced', { format: 'go', path: 'services/go/enhanced' }],
    ['orchestrator', java('utils/orchestrator')],
  ])), [
    { name: 'spring-tomcat', module_dir: 'services/java/spring/jvm/tomcat' },
    { name: 'orchestrator', module_dir: 'utils/orchestrator' },
  ]);
  assert.ok(modules.length > 0);
  assert.ok(modules.some(({ module_dir }) => module_dir === 'utils/orchestrator'));
});

test('rejects an empty selection and names or paths unsafe for the matrix or shell loops', () => {
  const invalid = [
    [],
    [['go-only', { format: 'go', path: 'services/go/enhanced' }]],
    [['Upper', java('services/java/a')]],
    [['spaced name', java('services/java/a')]],
    [['ok', java('services/java/../../etc')]],
    [['ok', java('services/java/./a')]],
    [['ok', java('services/java//a')]],
    [['ok', java('services/java/a/')]],
    [['ok', java('services/go/enhanced')]],
    [['ok', java('utils/orchestrator/../x')]],
    [['ok', java('services/java/a;rm')]],
    [['ok', java('services/java/a\nservices/java/b')]],
  ];
  for (const entries of invalid) {
    assert.throws(() => jvmModules(inventory(entries)), /Invalid JVM coverage inventory/, JSON.stringify(entries));
  }
});

test('formats the workflow matrix or one module directory per line', () => {
  const selected = [{ name: 'a', module_dir: 'services/java/a' }, { name: 'b', module_dir: 'utils/orchestrator' }];
  assert.deepEqual(JSON.parse(formatJvmModules(selected, [])), { include: selected });
  assert.equal(formatJvmModules(selected, ['--paths']), 'services/java/a\nutils/orchestrator');
});
