import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEventSource } from '@/__tests__/_helpers/useJobRunner.test-helpers';

type ClientEntry = {
  seq: number;
  ts: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  source: 'client';
  message: string;
};

const clientLogsMock = vi.hoisted(() => ({
  clearClientLogs: vi.fn(),
  setClientLogsMaxEntries: vi.fn(),
  subscribeClientLogs: vi.fn(),
}));

vi.mock('@/lib/clientLogs', () => clientLogsMock);

const appLogsConfigMock = vi.hoisted(() => ({ clientMaxEntries: 1000, serverMaxEntries: 2000 }));

vi.mock('@/app/hooks/useRuntimeConfig', () => ({ useAppLogsConfig: () => appLogsConfigMock }));

import AppLogs from '@/app/components/AppLogs';

function snapshotResponse(entries: unknown[] = []) {
  return new Response(JSON.stringify({ entries }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AppLogs', () => {
  let publishClientLogs: (entries: ClientEntry[]) => void;

  beforeEach(() => {
    appLogsConfigMock.serverMaxEntries = 2000;
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    clientLogsMock.subscribeClientLogs.mockImplementation(
      (subscriber: (entries: ClientEntry[]) => void) => {
        publishClientLogs = subscriber;
        subscriber([]);
        return vi.fn();
      },
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => snapshotResponse());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    MockEventSource.instances = [];
  });

  it('renders request metadata from the initial server snapshot', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      snapshotResponse([
        {
          seq: 1,
          ts: Date.now(),
          level: 'info',
          source: 'server',
          message: 'hello',
          meta: { requestId: 'abc123def456' },
        },
      ]),
    );

    render(<AppLogs />);

    expect(await screen.findByText('hello')).toBeInTheDocument();
    expect(screen.getByText(/RID abc123/i)).toBeInTheDocument();
    // One button, not one nested in another.
    const copy = screen.getByRole('button', { name: 'Copy request ID abc123' });
    expect(copy.querySelector('button, [role="button"]')).toBeNull();
    expect(copy.parentElement!.closest('button, [role="button"]')).toBeNull();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    fireEvent.click(copy);
    vi.unstubAllGlobals();
    expect(writeText).toHaveBeenCalledWith('abc123def456');
    expect(clientLogsMock.setClientLogsMaxEntries).toHaveBeenCalledWith(1000);
  });

  it('accepts valid SSE messages and ignores malformed payloads', async () => {
    render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const eventSource = MockEventSource.instances[0];
    expect(eventSource.url).toBe('/api/logs/stream');

    act(() => {
      eventSource.emitMessage('not-json');
      eventSource.emitMessage(
        JSON.stringify({ seq: 200, ts: 200, level: 'warn', message: 'live log' }),
      );
      eventSource.emitMessage(JSON.stringify({ ts: 300, level: 'info', message: 'invalid log' }));
    });

    expect(await screen.findByText('live log')).toBeInTheDocument();
    expect(screen.queryByText('invalid log')).not.toBeInTheDocument();
  });

  it('shows identical entries separately, and an entry from both sources once', async () => {
    const repeated = { ts: 100, level: 'info', source: 'server', message: 'same text' };
    vi.mocked(fetch).mockResolvedValueOnce(
      snapshotResponse([
        { ...repeated, seq: 1 },
        { ...repeated, seq: 2 },
      ]),
    );
    render(<AppLogs />);
    act(() => MockEventSource.instances[0].emitMessage(JSON.stringify({ ...repeated, seq: 2 })));
    await waitFor(() => expect(screen.getAllByText('same text')).toHaveLength(2));
  });

  it('filters client and server entries by source', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      snapshotResponse([
        { seq: 100, ts: 100, level: 'warn', source: 'server', message: 'server warning' },
      ]),
    );
    render(<AppLogs />);

    expect(await screen.findByText('server warning')).toBeInTheDocument();
    act(() => {
      publishClientLogs([
        { seq: 1, ts: 200, level: 'debug', source: 'client', message: 'client detail' },
      ]);
    });
    expect(await screen.findByText('client detail')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Server' }));
    expect(screen.getByText('server warning')).toBeInTheDocument();
    expect(screen.queryByText('client detail')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Client' }));
    expect(screen.queryByText('server warning')).not.toBeInTheDocument();
    expect(screen.getByText('client detail')).toBeInTheDocument();
  });

  it('falls back to another snapshot when the SSE connection fails', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(snapshotResponse())
      .mockResolvedValueOnce(
        snapshotResponse([
          { seq: 200, ts: 200, level: 'warn', source: 'server', message: 'fallback log' },
        ]),
      );
    const { unmount } = render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    const eventSource = MockEventSource.instances[0];
    act(() => {
      eventSource.emitError();
    });

    expect(await screen.findByText('fallback log')).toBeInTheDocument();
    unmount();
    expect(eventSource.close).toHaveBeenCalledOnce();
  });

  it('keeps the shown rows when older entries are dropped, so the text being read stays put', async () => {
    appLogsConfigMock.serverMaxEntries = 2;
    render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const entry = (seq: number, message: string) => ({
      seq,
      ts: 500,
      level: 'info' as const,
      source: 'client' as const,
      message,
    });
    const addServer = async (seq: number) => {
      MockEventSource.instances[0].emitMessage(JSON.stringify(entry(seq, `server ${seq}`)));
      await screen.findByText(`server ${seq}`);
    };
    await addServer(1);
    await addServer(2);
    const second = entry(2, 'client 2');
    publishClientLogs([entry(1, 'client 1'), second]);
    await screen.findByText('client 2');
    const read = ['server 2', 'client 2'].map((text) => ({ text, row: screen.getByText(text) }));

    // Each row formats its time once per render.
    const rowRenders = vi.spyOn(Date.prototype, 'toLocaleTimeString');
    await addServer(3);
    publishClientLogs([second, entry(3, 'client 3')]);
    await screen.findByText('client 3');
    expect(screen.queryByText('server 1')).not.toBeInTheDocument();
    expect(screen.queryByText('client 1')).not.toBeInTheDocument();
    for (const { text, row } of read) expect(screen.getByText(text)).toBe(row);
    // Only for the two new entries, not again for those already shown.
    expect(rowRenders).toHaveBeenCalledTimes(2);
  });

  it('follows new logs until the user scrolls up', async () => {
    render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const add = async (ts: number) => {
      MockEventSource.instances[0].emitMessage(
        JSON.stringify({ seq: ts, ts, level: 'info', message: `entry ${ts}` }),
      );
      await screen.findByText(`entry ${ts}`);
    };
    const box = screen.getByText('No logs to display').parentElement!;
    let scrollHeight = 0;
    Object.defineProperties(box, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => scrollHeight },
    });

    scrollHeight = 400;
    await add(1);
    expect(box.scrollTop).toBe(400);

    box.scrollTop = 50;
    fireEvent.scroll(box);
    scrollHeight = 420;
    await add(2);
    expect(box.scrollTop).toBe(50);
  });

  describe('reconnecting the live stream', () => {
    const sources = () => MockEventSource.instances;
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const fail = () => act(async () => sources().at(-1)!.emitError());
    /** Milliseconds until the next stream is opened, or null if none is within a minute. */
    const waitForNextSource = async () => {
      const before = sources().length;
      for (let ms = 100; ms <= 60_000; ms += 100) {
        await advance(100);
        if (sources().length > before) return ms;
      }
      return null;
    };

    beforeEach(() => {
      vi.useFakeTimers();
      // No jitter: the buffer passed to getRandomValues stays zero.
      vi.spyOn(crypto, 'getRandomValues').mockImplementation((buffer) => buffer);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('resumes from the newest entry and shows new logs', async () => {
      render(<AppLogs />);
      await advance(0);
      act(() =>
        sources()[0].emitMessage(
          JSON.stringify({ seq: 200, ts: 200, level: 'info', message: 'before' }),
        ),
      );
      await fail();
      expect(sources()).toHaveLength(1);

      expect(await waitForNextSource()).not.toBeNull();
      expect(sources()[1].url).toBe('/api/logs/stream?lastEventId=200');
      act(() =>
        sources()[1].emitMessage(
          JSON.stringify({ seq: 300, ts: 300, level: 'info', message: 'after' }),
        ),
      );
      await advance(100);
      expect(screen.getByText('before')).toBeInTheDocument();
      expect(screen.getByText('after')).toBeInTheDocument();
    });

    it('resumes from the newest entry when a snapshot arrives late', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(
        snapshotResponse([
          { seq: 199, ts: 199, level: 'info', source: 'server', message: 'older' },
        ]),
      );
      render(<AppLogs />);
      act(() =>
        sources()[0].emitMessage(
          JSON.stringify({ seq: 200, ts: 200, level: 'info', message: 'newest' }),
        ),
      );
      await advance(100);
      expect(screen.getByText('older')).toBeInTheDocument();
      await fail();
      await waitForNextSource();
      expect(sources()[1].url).toBe('/api/logs/stream?lastEventId=200');
    });

    it('keeps trying with growing delays, and starts over after a connection', async () => {
      render(<AppLogs />);
      await advance(0);
      const delays: Array<number | null> = [];
      for (let i = 0; i < 8; i++) {
        await fail();
        delays.push(await waitForNextSource());
      }
      expect(delays).not.toContain(null);
      expect(delays[1]).toBeGreaterThan(delays[0]!);
      expect(delays[7]).toBe(delays[6]);

      await act(async () => sources().at(-1)!.emitOpen());
      await fail();
      expect(await waitForNextSource()).toBe(delays[0]);
    });

    it('schedules one reconnect when a stream reports several errors', async () => {
      render(<AppLogs />);
      await advance(0);
      await act(async () => {
        sources()[0].emitError();
        sources()[0].emitError();
      });
      await advance(60_000);
      expect(sources()).toHaveLength(2);
    });

    it('does not reconnect after unmounting', async () => {
      const { unmount } = render(<AppLogs />);
      await advance(0);
      await fail();
      unmount();
      await advance(60_000);
      expect(sources()).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it.each(['initial', 'open', 'error'] as const)(
    'cancels the queued %s snapshot when unmounted',
    async (trigger) => {
      const { unmount } = render(<AppLogs />);
      const eventSource = MockEventSource.instances[0];

      act(() => {
        if (trigger === 'open') eventSource.emitOpen();
        if (trigger === 'error') eventSource.emitError();
      });
      unmount();

      await act(async () => {
        await Promise.resolve();
      });

      expect(fetch).not.toHaveBeenCalled();
      expect(eventSource.close).toHaveBeenCalledOnce();
    },
  );

  it.each(['initial', 'open', 'error'] as const)(
    'aborts an in-flight %s snapshot when unmounted',
    async (trigger) => {
      vi.mocked(fetch).mockImplementation(() => new Promise<Response>(() => {}));
      const { unmount } = render(<AppLogs />);

      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        const eventSource = MockEventSource.instances[0];
        if (trigger === 'open') eventSource.emitOpen();
        if (trigger === 'error') eventSource.emitError();
      });

      expect(fetch).toHaveBeenCalledTimes(trigger === 'initial' ? 1 : 2);
      const signals = vi.mocked(fetch).mock.calls.map(([, options]) => options?.signal);
      for (const signal of signals) {
        expect(signal).toBeDefined();
        expect(signal?.aborted).toBe(false);
      }

      unmount();

      for (const signal of signals) {
        expect(signal?.aborted).toBe(true);
      }
    },
  );

  it.each(['fetch', 'body'] as const)(
    'ignores a late snapshot after effect replacement while awaiting %s',
    async (phase) => {
      const entries = [
        { seq: 100, ts: 100, level: 'info', source: 'server', message: 'stale snapshot' },
      ];
      const response = snapshotResponse(entries);
      let resolvePending!: () => void;
      if (phase === 'fetch') {
        vi.mocked(fetch).mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            resolvePending = () => resolve(response);
          }),
        );
      } else {
        vi.spyOn(response, 'json').mockImplementation(
          () =>
            new Promise((resolve) => {
              resolvePending = () => resolve({ entries });
            }),
        );
        vi.mocked(fetch).mockResolvedValueOnce(response);
      }

      const { rerender } = render(<AppLogs />);
      await act(async () => {
        await Promise.resolve();
      });

      appLogsConfigMock.serverMaxEntries = 2001;
      rerender(<AppLogs />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(2);

      await act(async () => {
        MockEventSource.instances[1].emitMessage(
          JSON.stringify({ seq: 200, ts: 200, level: 'info', message: 'active log' }),
        );
        resolvePending();
      });

      expect(await screen.findByText('active log')).toBeInTheDocument();
      expect(screen.queryByText('stale snapshot')).not.toBeInTheDocument();
    },
  );

  it('keeps the active Strict Mode connection independent of the cleaned-up connection', async () => {
    const { unmount } = render(<AppLogs />, { reactStrictMode: true });
    expect(MockEventSource.instances).toHaveLength(2);
    const [closedSource, activeSource] = MockEventSource.instances;

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(closedSource.close).toHaveBeenCalledOnce();
    expect(activeSource.close).not.toHaveBeenCalled();

    await act(async () => {
      closedSource.emitOpen();
      closedSource.emitMessage(
        JSON.stringify({ seq: 100, ts: 100, level: 'info', message: 'stale log' }),
      );
      activeSource.emitMessage(
        JSON.stringify({ seq: 200, ts: 200, level: 'info', message: 'active log' }),
      );
    });

    expect(await screen.findByText('active log')).toBeInTheDocument();
    expect(screen.queryByText('stale log')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledOnce();

    unmount();
    expect(closedSource.close).toHaveBeenCalledOnce();
    expect(activeSource.close).toHaveBeenCalledOnce();
  });

  it('clears client and server logs through their owning boundaries', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      snapshotResponse([
        { seq: 100, ts: 100, level: 'info', source: 'server', message: 'to clear' },
      ]),
    );
    render(<AppLogs />);
    expect(await screen.findByText('to clear')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(clientLogsMock.clearClientLogs).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith('/api/logs', {
        method: 'DELETE',
      }),
    );
    await waitFor(() => expect(screen.queryByText('to clear')).not.toBeInTheDocument());
  });

  it('does not bring back entries that were on their way while clearing', async () => {
    render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const emit = (seq: number, message: string) =>
      MockEventSource.instances[0].emitMessage(
        JSON.stringify({ seq, ts: seq, level: 'info', message }),
      );
    // Received, but not shown yet.
    emit(1, 'cleared');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    });
    emit(2, 'new');
    expect(await screen.findByText('new')).toBeInTheDocument();
    expect(screen.queryByText('cleared')).not.toBeInTheDocument();
  });

  it('says so when the server logs could not be cleared, and keeps them', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      snapshotResponse([
        { seq: 1, ts: 1, level: 'info', source: 'server', message: 'still there' },
      ]),
    );
    render(<AppLogs />);
    await screen.findByText('still there');
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ message: 'not today' }, { status: 500 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(
      await screen.findByText('Failed to clear the server logs: not today'),
    ).toBeInTheDocument();
    expect(screen.getByText('still there')).toBeInTheDocument();
  });

  it('shows entries that arrive together in one step', async () => {
    render(<AppLogs />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const rows: number[] = [];
    const box = screen.getByText('No logs to display').parentElement!;
    const observer = new MutationObserver(() => rows.push(screen.queryAllByText(/^burst/).length));
    observer.observe(box, { childList: true });
    for (let seq = 1; seq <= 50; seq++) {
      MockEventSource.instances[0].emitMessage(
        JSON.stringify({ seq, ts: seq, level: 'info', message: `burst ${seq}` }),
      );
    }
    await screen.findByText('burst 50');
    observer.disconnect();
    expect(new Set(rows)).toEqual(new Set([50]));
  });
});
