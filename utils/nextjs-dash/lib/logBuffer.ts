import { envNumber } from './env';
import type { LogEntry } from './loggingTypes';
import { DEFAULT_APP_LOGS_RUNTIME_CONFIG } from './runtimeConfigTypes';

/**
 * Very small in-memory ring buffer for logs.
 *
 * Notes:
 * - This is best-effort and process-local. In serverless/edge it won't be reliable.
 * - For our docker-compose dev environment it's good enough.
 */
class LogBuffer {
  private readonly maxEntries: number;
  private entries: LogEntry[] = [];
  /**
   * Starts from the clock, so that numbers also grow across restarts. Otherwise a browser
   * that outlives a restart would skip new entries as already seen.
   */
  private lastSeq = Date.now() * 1000;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  add(entry: Omit<LogEntry, 'seq'>) {
    this.lastSeq += 1;
    this.entries.push({ seq: this.lastSeq, ...entry });
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(this.entries.length - this.maxEntries);
    }
  }

  /** Returns the entries after `afterSeq`, or all of them if this buffer never got that far. */
  snapshot({ afterSeq }: { afterSeq?: number } = {}) {
    if (afterSeq === undefined || afterSeq > this.lastSeq) return [...this.entries];
    return this.entries.filter((e) => e.seq > afterSeq);
  }

  clear() {
    this.entries = [];
  }
}

declare global {
  // Persist across HMR in dev
  var __NEXTJS_DASH_LOG_BUFFER__: LogBuffer | undefined;
}

/** The Logs page shows as many entries as the buffer keeps. */
export function readServerLogsMaxEntries(): number {
  return envNumber('APP_LOGS_SERVER_MAX_ENTRIES', DEFAULT_APP_LOGS_RUNTIME_CONFIG.serverMaxEntries);
}

/** Reads the number of the last entry a client has, or undefined if it has none. */
export function readLastSeq(request: Request): number | undefined {
  const raw =
    request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('lastEventId');
  return raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export function getServerLogBuffer() {
  globalThis.__NEXTJS_DASH_LOG_BUFFER__ ??= new LogBuffer(readServerLogsMaxEntries());
  return globalThis.__NEXTJS_DASH_LOG_BUFFER__;
}
