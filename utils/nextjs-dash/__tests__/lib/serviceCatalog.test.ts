import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_TARGETS,
  findServiceGroup,
  SERVICE_GROUPS,
  SERVICE_NAMES,
} from '@/lib/serviceCatalog';

// Missing in the dashboard's own image build, which copies only this module.
const HEALTH_CONFIG = '../orchestrator/src/main/resources/application.yml';

describe('service catalogue', () => {
  it.skipIf(!existsSync(HEALTH_CONFIG))('has the services the orchestrator checks', () => {
    const config = readFileSync(HEALTH_CONFIG, 'utf8');
    const checked = [...config.matchAll(/^ {6}([\w-]+):\r?\n {8}base-url:/gm)].map(([, n]) => n);
    expect(checked).toContain('grafana');
    expect(SERVICE_NAMES.toSorted()).toEqual(checked.toSorted());
  });

  it('lists each service and each target once', () => {
    expect(new Set(SERVICE_NAMES).size).toBe(SERVICE_NAMES.length);
    expect(new Set(BENCHMARK_TARGETS.map(({ url }) => url)).size).toBe(BENCHMARK_TARGETS.length);
  });

  it('knows only exact names', () => {
    expect(findServiceGroup('quarkus-jvm')?.label).toBe('Quarkus');
    for (const name of ['grafana loki', 'quarkus-', 'Grafana', 'toString', '']) {
      expect(findServiceGroup(name)).toBeUndefined();
    }
  });

  it('gives every benchmark service a target', () => {
    const targeted = new Set(BENCHMARK_TARGETS.map(({ service }) => service));
    for (const group of SERVICE_GROUPS) {
      for (const name of Object.keys(group.services)) {
        expect(targeted.has(name), name).toBe(group.kind === 'benchmark');
      }
    }
  });
});
