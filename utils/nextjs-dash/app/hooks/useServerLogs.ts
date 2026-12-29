'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createBatcher } from '@/lib/batch';
import { fetchJson } from '@/lib/fetchJson';
import { computeReconnectDelay } from '@/lib/jobRunner/random';
import type { LogEntry } from '@/lib/loggingTypes';
import { mergeServerLogs, parseServerLog } from '@/lib/serverLogs';

/** Rendering once per entry is slow when many arrive together, as on connecting. */
export const LOG_BATCH_MS = 100;

/** Follows the server log: a snapshot first, then the live stream, which it keeps reopening. */
export function useServerLogs(maxEntries: number) {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  /** The highest number received, whether or not it is on the page yet. */
  const lastSeqRef = useRef(0);
  /** Entries up to this number were cleared, and may still be on their way here. */
  const clearedSeqRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const batcher = createBatcher<LogEntry>((batch) => {
      const incoming = batch.filter(({ seq }) => seq > clearedSeqRef.current);
      if (incoming.length) setEntries((shown) => mergeServerLogs(shown, incoming, maxEntries));
    }, LOG_BATCH_MS);
    let source: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let failedAttempts = 0;

    const receive = (incoming: LogEntry[]) => {
      if (!incoming.length) return;
      lastSeqRef.current = Math.max(lastSeqRef.current, ...incoming.map(({ seq }) => seq));
      batcher.add(...incoming);
    };

    const loadSnapshot = () => {
      // Later, so that an effect that is cleaned up at once sends nothing.
      queueMicrotask(async () => {
        if (signal.aborted) return;
        try {
          const data = await fetchJson<{ entries?: LogEntry[] }>('/api/logs', { signal });
          if (!signal.aborted && Array.isArray(data?.entries)) receive(data.entries);
        } catch {
          // The live stream, or the snapshot after the next reconnect, brings the entries.
        }
      });
    };

    const connect = () => {
      const query = lastSeqRef.current ? `?lastEventId=${lastSeqRef.current}` : '';
      const opened = new EventSource(`/api/logs/stream${query}`);
      source = opened;

      opened.onopen = () => {
        failedAttempts = 0;
        loadSnapshot();
      };
      opened.onmessage = (event: MessageEvent<string>) => {
        if (signal.aborted) return;
        const entry = parseServerLog(event.data);
        if (entry) receive([entry]);
      };
      opened.onerror = () => {
        if (signal.aborted || source !== opened) return;
        // The browser gives up after an HTTP error, such as a proxy's 502 during a
        // restart. Close the stream and reconnect here so every failure is retried.
        opened.close();
        source = null;
        failedAttempts += 1;
        reconnectTimer = window.setTimeout(connect, computeReconnectDelay(failedAttempts));
        loadSnapshot();
      };
    };

    loadSnapshot();
    connect();

    return () => {
      controller.abort();
      window.clearTimeout(reconnectTimer);
      source?.close();
      batcher.cancel();
    };
  }, [maxEntries]);

  /** Empties the log on the server, then here. Rejects if the server could not do it. */
  const clear = useCallback(async () => {
    const lastSeq = lastSeqRef.current;
    await fetchJson('/api/logs', { method: 'DELETE' });
    clearedSeqRef.current = lastSeq;
    setEntries((shown) => shown.filter(({ seq }) => seq > lastSeq));
  }, []);

  return { entries, clear };
}
