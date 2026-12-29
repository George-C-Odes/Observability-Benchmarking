'use client';

import { useEffect, useState } from 'react';
import { createBatcher } from '@/lib/batch';
import { setClientLogsMaxEntries, subscribeClientLogs } from '@/lib/clientLogs';
import type { LogEntry } from '@/lib/loggingTypes';
import { LOG_BATCH_MS } from './useServerLogs';

/** The captured console output of this browser tab. */
export function useClientLogs(maxEntries: number): LogEntry[] {
  const [entries, setEntries] = useState<LogEntry[]>([]);

  useEffect(() => {
    setClientLogsMaxEntries(maxEntries);
  }, [maxEntries]);

  useEffect(() => {
    // Each notification carries all entries, so only the last one of a batch counts.
    const batcher = createBatcher<LogEntry[]>((snapshots) => {
      setEntries(snapshots.at(-1)!);
    }, LOG_BATCH_MS);
    const unsubscribe = subscribeClientLogs((snapshot) => batcher.add(snapshot));
    return () => {
      unsubscribe();
      batcher.cancel();
    };
  }, []);

  return entries;
}
