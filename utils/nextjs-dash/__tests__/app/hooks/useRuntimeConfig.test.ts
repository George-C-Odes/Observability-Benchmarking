import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  useAppLogsConfig,
  useLoggingConfig,
  useScriptRunnerConfig,
  useServiceActionsConfig,
} from '@/app/hooks/useRuntimeConfig';
import { DEFAULT_LOGGING_RUNTIME_CONFIG } from '@/lib/loggingTypes';
import {
  DEFAULT_APP_LOGS_RUNTIME_CONFIG,
  DEFAULT_SCRIPT_RUNNER_RUNTIME_CONFIG,
  DEFAULT_SERVICE_ACTIONS_RUNTIME_CONFIG,
} from '@/lib/runtimeConfigTypes';
import { silenceConsole } from '@/__tests__/_helpers/consoleSpy';

afterEach(() => vi.restoreAllMocks());

const settle = () => act(async () => {});

describe.each([
  [
    '/api/app-logs/config',
    useAppLogsConfig,
    DEFAULT_APP_LOGS_RUNTIME_CONFIG,
    { clientMaxEntries: 111 },
  ],
  [
    '/api/logging/config',
    useLoggingConfig,
    DEFAULT_LOGGING_RUNTIME_CONFIG,
    { clientLogLevel: 'debug' },
  ],
  [
    '/api/script-runner/config',
    useScriptRunnerConfig,
    DEFAULT_SCRIPT_RUNNER_RUNTIME_CONFIG,
    { maxExecutionLogLines: 999 },
  ],
  [
    '/api/service-actions/config',
    useServiceActionsConfig,
    DEFAULT_SERVICE_ACTIONS_RUNTIME_CONFIG,
    { enabled: { grafana: false } },
  ],
])('the settings from %s', (endpoint, useConfig: () => object, defaults, values) => {
  it('start as the defaults, and keep those that the answer leaves out', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(values));
    const { result } = renderHook(() => useConfig());
    expect(result.current).toEqual(defaults);
    await settle();
    expect(result.current).toEqual({ ...defaults, ...values });
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([endpoint]);
  });

  it.each([
    ['an HTTP error', () => Promise.resolve(new Response('no', { status: 503 }))],
    ['a network error', () => Promise.reject(new Error('offline'))],
  ])('stay the defaults after %s, which is logged', async (_kind, answer) => {
    const { error } = silenceConsole();
    vi.spyOn(globalThis, 'fetch').mockImplementation(answer);
    const { result } = renderHook(() => useConfig());
    await settle();
    expect(result.current).toEqual(defaults);
    expect(error).toHaveBeenCalledOnce();
  });
});

it('stops loading the settings when unmounted, without logging an error', async () => {
  const { error } = silenceConsole();
  let signal: AbortSignal | null | undefined;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    signal = init?.signal;
    return new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason as Error));
    });
  });
  const { unmount } = renderHook(() => useLoggingConfig());
  unmount();
  await settle();
  expect(signal?.aborted).toBe(true);
  expect(error).not.toHaveBeenCalled();
});
