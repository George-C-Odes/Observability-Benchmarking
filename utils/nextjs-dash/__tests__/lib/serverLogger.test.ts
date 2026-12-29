import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { silenceConsole } from '@/__tests__/_helpers/consoleSpy';

import { withRequestContext } from '@/lib/requestContext';
import { logServer } from '@/lib/serverLogger';

describe('serverLogger output mode', () => {
  it.each(['json', 'plain'] as const)(
    'routes each level to its matching console method (%s)',
    (output) => {
      vi.stubEnv('NEXTJS_DASH_SERVER_LOG_OUTPUT', output);
      logServer('debug', 'debug message');
      logServer('info', 'info message');
      logServer('warn', 'warn message');
      logServer('error', 'error message');
      for (const [level, method] of [
        ['debug', 'debug'],
        ['info', 'log'],
        ['warn', 'warn'],
        ['error', 'error'],
      ] as const) {
        expect(console[method]).toHaveBeenCalledTimes(1);
        if (output === 'plain') {
          expect(console[method]).toHaveBeenCalledWith('%s', '', `${level} message`);
        } else {
          const [line] = vi.mocked(console[method]).mock.calls[0];
          expect(JSON.parse(String(line))).toMatchObject({
            level,
            message: `${level} message`,
            source: 'nextjs-dash',
          });
        }
      }
    },
  );

  it('defaults to info level and drops debug messages', () => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_LEVEL', undefined);
    logServer('debug', 'hidden');
    logServer('info', 'visible');
    expect(console.debug).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledTimes(1);
  });

  beforeEach(() => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_LEVEL', 'debug');
    silenceConsole();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('emits a single JSON line when output=json', () => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_OUTPUT', 'json');

    logServer('info', 'hello', { a: 1 });

    expect(console.log).toHaveBeenCalledTimes(1);
    const [line] = (console.log as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    expect(typeof line).toBe('string');

    const parsed = JSON.parse(String(line)) as { level: string; message: string; source: string };
    expect(parsed.level).toBe('info');
    expect(parsed.message).toContain('hello');
    expect(parsed.source).toBe('nextjs-dash');
  });

  it('emits legacy console args when output=plain', () => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_OUTPUT', 'plain');

    logServer('warn', 'hello', { a: 1 });

    expect(console.warn).toHaveBeenCalledTimes(1);
    const args = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];

    expect(args.length).toBeGreaterThanOrEqual(3);
    expect(args[0]).toBe('%s');
    expect(args[2]).toBe('hello');
    expect(args[3]).toEqual({ a: 1 });
  });

  it('keeps a client-supplied request ID out of the plain format string', () => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_OUTPUT', 'plain');

    withRequestContext(() => logServer('info', 'hello'), '%s%o%c');

    expect(console.log).toHaveBeenCalledWith('%s', '[rid:%s%o%c]', 'hello');
  });

  it.each([undefined, 'xml'])('prints plain lines when the output is %j', (output) => {
    vi.stubEnv('NEXTJS_DASH_SERVER_LOG_OUTPUT', output);
    logServer('error', 'boom');
    expect(console.error).toHaveBeenCalledWith('%s', '', 'boom');
  });
});
