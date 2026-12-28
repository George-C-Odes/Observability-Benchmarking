import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';

import AppLogs from '@/app/components/AppLogs';
import BenchmarkTargets from '@/app/components/BenchmarkTargets';
import EnvEditor from '@/app/components/EnvEditor';
import ProjectHub from '@/app/components/ProjectHub';
import ScriptRunner from '@/app/components/ScriptRunner';
import ServiceHealth from '@/app/components/ServiceHealth';
import SystemInfo from '@/app/components/SystemInfo';
import { silenceConsole } from '@/__tests__/_helpers/consoleSpy';
import {
  installMockGlobals,
  restoreMockGlobals,
} from '@/__tests__/_helpers/useJobRunner.test-helpers';

const SERVICES = [
  { name: 'grafana', status: 'up' },
  { name: 'loki', status: 'down' },
];

function answer(url: string, method: string): Response {
  if (url.startsWith('/api/health')) {
    const name = new URL(url, 'http://x').searchParams.get('service');
    return Response.json({ services: SERVICES.filter((s) => !name || s.name === name) });
  }
  // Refused, so that the buttons come back instead of waiting for a job.
  if (url === '/api/docker/control' || url === '/api/orchestrator/submit') {
    return Response.json({ error: 'busy' }, { status: 503 });
  }
  if (url === '/api/scripts') {
    const script = { name: 'Build', description: 'd', command: 'c', category: 'build-img' };
    return Response.json({ scripts: [script] });
  }
  if (url === '/api/env' && method === 'GET') {
    return Response.json({
      content: 'HOST_REPO: /x',
      validation: { loaded: true, hostRepoSet: true },
    });
  }
  if (url === '/api/benchmark-targets' && method === 'GET') {
    // Neither all nor none, so that both of those filters leave something to save.
    return Response.json({ urls: ['http://go:8080/hello/virtual'] });
  }
  return Response.json({});
}

let requests: number;
/** While set, requests wait for this. */
let gate: PromiseWithResolvers<void> | null;

beforeEach(() => {
  installMockGlobals();
  silenceConsole();
  requests = 0;
  gate = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    requests += 1;
    await gate?.promise;
    return answer(String(input), init?.method ?? 'GET');
  });
});

afterEach(() => {
  restoreMockGlobals();
  vi.restoreAllMocks();
});

const settle = () => act(async () => {});
const nameOf = (button: Element) => (button.ariaLabel ?? button.textContent).trim();

/**
 * Not by role, which takes seconds with this many buttons. Toggles are left out: they only change
 * the page, and Benchmark Targets has over 50.
 */
const usableButtons = () =>
  [
    ...document.querySelectorAll<HTMLElement>(':is(button, [role="button"]):not([aria-pressed])'),
  ].filter(
    (button) =>
      !button.matches(':disabled, [aria-disabled="true"]') &&
      !button.closest('[aria-hidden="true"]'),
  );

async function expectFocusKept(name: string) {
  await waitFor(() => {
    const focused = document.activeElement;
    expect(focused, `focus after "${name}"`).not.toBe(document.body);
    expect(focused?.matches(':disabled'), `"${name}" was disabled while focused`).toBe(false);
  });
}

/** Clicks each button once and returns the names of those that sent a request. */
async function clickEverything(): Promise<string[]> {
  // Cancel would close the dialog before its other button is reached.
  const seen = new Set(['Cancel']);
  const senders: string[] = [];
  for (;;) {
    const button = usableButtons().find((candidate) => !seen.has(nameOf(candidate)));
    if (!button) return senders;
    const name = nameOf(button);
    seen.add(name);
    const before = requests;
    gate = Promise.withResolvers<void>();
    button.focus();
    fireEvent.click(button);
    await settle();
    const sent = requests > before;
    if (sent) {
      senders.push(name);
      await expectFocusKept(name);
    }
    gate.resolve();
    gate = null;
    await settle();
    if (!sent) continue;
    // A dialog hides the page until it has closed.
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
    await expectFocusKept(name);
  }
}

/**
 * The lists show that the buttons were really found. Add new ones here. If the focus check fails,
 * use `BusyButton` instead of disabling a button that was just clicked.
 */
it.each<[string, ComponentType, string[]]>([
  [
    'Service Health',
    ServiceHealth,
    [
      'Refresh All',
      'Refresh grafana',
      'Restart grafana',
      'Stop grafana',
      'Recreate grafana',
      // In the confirmation dialog.
      'Delete',
      'Refresh loki',
      'Start loki',
    ],
  ],
  ['Script Runner', ScriptRunner, ['Refresh', 'Execute Build']],
  ['Environment Config', EnvEditor, ['Save Changes', 'Reload']],
  ['Benchmark Targets', BenchmarkTargets, ['Save Changes', 'Reload']],
  ['Logs', AppLogs, ['Clear']],
  ['System Info', SystemInfo, []],
  ['Project Hub', ProjectHub, []],
])('%s: buttons that send a request keep the focus', async (_page, Page, expected) => {
  render(<Page />);
  await settle();
  expect((await clickEverything()).toSorted()).toEqual(expected.toSorted());
});
