import { afterEach, describe, expect, it, vi } from 'vitest';
import { getServerLogBuffer } from '@/lib/logBuffer';
import { DEFAULT_APP_LOGS_RUNTIME_CONFIG } from '@/lib/runtimeConfigTypes';

describe('logBuffer', () => {
  afterEach(() => {
    globalThis.__NEXTJS_DASH_LOG_BUFFER__ = undefined;
    vi.unstubAllEnvs();
  });

  it.each(['2', 'invalid', '0', '-1', 'Infinity', ''])(
    'uses a valid env capacity or the default (%s)',
    (capacity) => {
      globalThis.__NEXTJS_DASH_LOG_BUFFER__ = undefined;
      vi.stubEnv('APP_LOGS_SERVER_MAX_ENTRIES', capacity);
      const buffer = getServerLogBuffer();
      for (let ts = 1; ts <= 2001; ts++) {
        buffer.add({ ts, level: 'info', source: 'server', message: String(ts) });
      }
      const expectedSize = capacity === '2' ? 2 : DEFAULT_APP_LOGS_RUNTIME_CONFIG.serverMaxEntries;
      expect(buffer.snapshot()).toHaveLength(expectedSize);
      expect(buffer.snapshot()[0].ts).toBe(2002 - expectedSize);
      expect(getServerLogBuffer()).toBe(buffer);
    },
  );

  const entry = (message: string, ts = 100) =>
    ({ ts, level: 'info', source: 'server', message }) as const;
  const messages = (buffer: ReturnType<typeof getServerLogBuffer>, afterSeq?: number) =>
    buffer.snapshot({ afterSeq }).map((e) => e.message);

  it('tells apart entries from the same millisecond, and survives a clock set back', () => {
    const buffer = getServerLogBuffer();
    buffer.add(entry('one'));
    const [{ seq }] = buffer.snapshot();
    buffer.add(entry('two'));
    buffer.add(entry('three', 50));
    expect(messages(buffer, seq)).toEqual(['two', 'three']);
  });

  it('keeps counting after it is cleared', () => {
    const buffer = getServerLogBuffer();
    buffer.add(entry('before'));
    const [{ seq }] = buffer.snapshot();
    buffer.clear();
    expect(messages(buffer, seq)).toEqual([]);
    buffer.add(entry('after'));
    expect(messages(buffer, seq)).toEqual(['after']);
  });

  it('gives a reader from before a restart everything since', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const old = getServerLogBuffer();
      for (let i = 0; i < 400; i++) old.add(entry('old'));
      const seq = old.snapshot().at(-1)!.seq;

      vi.setSystemTime(1_000_001);
      globalThis.__NEXTJS_DASH_LOG_BUFFER__ = undefined;
      // More entries than the old buffer had, so counting from zero would hide some.
      for (let i = 0; i < 450; i++) getServerLogBuffer().add(entry('new'));
      expect(messages(getServerLogBuffer(), seq)).toHaveLength(450);

      // The clock went back, so the new numbers are lower than the old ones.
      vi.setSystemTime(500_000);
      globalThis.__NEXTJS_DASH_LOG_BUFFER__ = undefined;
      getServerLogBuffer().add(entry('newest'));
      expect(messages(getServerLogBuffer(), seq)).toEqual(['newest']);
    } finally {
      vi.useRealTimers();
    }
  });
});
