import { describe, expect, it } from 'vitest';
import type { LogEntry } from '@/lib/loggingTypes';
import { mergeServerLogs, parseServerLog } from '@/lib/serverLogs';

const entry = (seq: number, message = `m${seq}`): LogEntry => ({
  seq,
  ts: 1000 + seq,
  level: 'info',
  source: 'server',
  message,
});

describe('mergeServerLogs', () => {
  it('orders by number and keeps the newest', () => {
    const merged = mergeServerLogs([entry(2), entry(4)], [entry(5), entry(1), entry(3)], 3);
    expect(merged.map(({ seq }) => seq)).toEqual([3, 4, 5]);
  });

  it('keeps the shown object when an entry arrives again', () => {
    const shown = entry(1);
    const merged = mergeServerLogs([shown], [entry(1), entry(2)], 10);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(shown);
  });
});

describe('parseServerLog', () => {
  it('reads an entry, which always counts as from the server', () => {
    const { source, ...sent } = entry(7, '');
    expect(parseServerLog(JSON.stringify(sent))).toEqual({ ...sent, source });
    expect(parseServerLog(JSON.stringify({ ...sent, source: 'client' }))?.source).toBe('server');
  });

  it.each([
    'not json',
    'null',
    '{}',
    ...(['seq', 'ts', 'level', 'message'] as const).map((key) =>
      JSON.stringify({ ...entry(1), [key]: undefined }),
    ),
    JSON.stringify({ ...entry(1), message: 5 }),
  ])('ignores %s', (data) => {
    expect(parseServerLog(data)).toBeNull();
  });
});
