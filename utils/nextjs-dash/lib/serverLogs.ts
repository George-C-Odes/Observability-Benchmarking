import type { BufferedLogEntry } from './logBuffer';

/**
 * Adds server entries to those already shown, ordered by number. The same entry can arrive
 * twice, once from the live stream and once from a snapshot.
 */
export function mergeServerLogs(
  shown: BufferedLogEntry[],
  incoming: BufferedLogEntry[],
  maxEntries: number,
): BufferedLogEntry[] {
  const bySeq = new Map([...shown, ...incoming].map((entry) => [entry.seq, entry]));
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-maxEntries);
}
