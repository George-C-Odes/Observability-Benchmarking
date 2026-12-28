import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getServerLogBuffer } from '@/lib/logBuffer';
import { GET } from '@/app/api/logs/stream/route';

describe('/api/logs/stream route', () => {
  it.each(['', '?lastEventId=100', '?lastEventId=invalid'])(
    'follows an initially empty buffer (%s) and avoids duplicate entries',
    async (query) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      try {
        const response = GET(
          new NextRequest(`http://localhost/api/logs/stream${query}`, { signal: abort.signal }),
        );
        const reader = response.body!.getReader();
        await vi.advanceTimersByTimeAsync(1000);
        getServerLogBuffer().add({ ts: 200, level: 'info', source: 'server', message: 'new' });
        await vi.advanceTimersByTimeAsync(1000);
        expect(new TextDecoder().decode((await reader.read()).value)).toContain('"message":"new"');
        await vi.advanceTimersByTimeAsync(1000);
        abort.abort();
        expect((await reader.read()).done).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        abort.abort();
        vi.useRealTimers();
      }
    },
  );
  beforeEach(() => {
    getServerLogBuffer().clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('replays buffered entries, follows new entries, pings, and cleans up on abort', async () => {
    const intervalCallbacks: Array<() => void> = [];
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((
      callback: () => void,
    ) => {
      intervalCallbacks.push(callback);
      return intervalCallbacks.length;
    }) as typeof setInterval);
    const clearIntervalSpy = vi
      .spyOn(globalThis, 'clearInterval')
      .mockImplementation(() => undefined);

    const buffer = getServerLogBuffer();
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'old' });
    buffer.add({ ts: 200, level: 'warn', source: 'server', message: 'replayed' });

    const [old] = buffer.snapshot();
    const abortController = new AbortController();
    const request = new NextRequest(`http://localhost/api/logs/stream?lastEventId=${old.seq}`, {
      signal: abortController.signal,
    });
    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/event-stream; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-cache, no-transform');
    expect(response.headers.get('Connection')).toBe('keep-alive');
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const replay = decoder.decode((await reader.read()).value);
    expect(replay).toContain('"message":"replayed"');
    expect(replay).toMatch(new RegExp(`^id: ${old.seq + 1}\\ndata: `));
    expect(replay).not.toContain('"message":"old"');

    // Same millisecond as the entry before it.
    buffer.add({ ts: 200, level: 'error', source: 'server', message: 'followed' });
    intervalCallbacks[1]();
    expect(decoder.decode((await reader.read()).value)).toContain('"message":"followed"');

    intervalCallbacks[0]();
    expect(decoder.decode((await reader.read()).value)).toBe(': ping\n\n');

    abortController.abort();
    expect((await reader.read()).done).toBe(true);
    expect(clearIntervalSpy).toHaveBeenCalledTimes(2);
  });

  it('resumes from the Last-Event-ID header', async () => {
    const buffer = getServerLogBuffer();
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'seen' });
    buffer.add({ ts: 100, level: 'info', source: 'server', message: 'unseen' });
    const abort = new AbortController();
    const response = GET(
      new NextRequest('http://localhost/api/logs/stream', {
        headers: { 'Last-Event-ID': String(buffer.snapshot()[0].seq) },
        signal: abort.signal,
      }),
    );
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"unseen"');
    abort.abort();
  });

  it('treats an invalid lastEventId as an unfiltered replay', async () => {
    vi.spyOn(globalThis, 'setInterval').mockImplementation(
      (() => 1) as unknown as typeof setInterval,
    );
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => undefined);
    getServerLogBuffer().add({ ts: 100, level: 'info', source: 'server', message: 'visible' });

    const abortController = new AbortController();
    const response = await GET(
      new NextRequest('http://localhost/api/logs/stream?lastEventId=invalid', {
        signal: abortController.signal,
      }),
    );
    const reader = response.body!.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"message":"visible"');
    abortController.abort();
  });
});
