import type { LogEntry } from './loggingTypes';

/**
 * Adds server entries to those already shown, ordered by number. The same entry can arrive
 * twice, once from the live stream and once from a snapshot. The shown one stays, so that its
 * row need not render again.
 */
export function mergeServerLogs(
  shown: LogEntry[],
  incoming: LogEntry[],
  maxEntries: number,
): LogEntry[] {
  const bySeq = new Map([...incoming, ...shown].map((entry) => [entry.seq, entry]));
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-maxEntries);
}

/** Reads one event of the live stream. Returns null for anything that is not an entry. */
export function parseServerLog(data: string): LogEntry | null {
  try {
    const entry = JSON.parse(data) as Partial<LogEntry> | null;
    if (!entry?.seq || !entry.ts || !entry.level || typeof entry.message !== 'string') return null;
    return { ...(entry as LogEntry), source: 'server' };
  } catch {
    return null;
  }
}
