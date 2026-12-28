export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface BufferedLogEntry {
  /** Identifies the entry. Later entries have higher numbers. */
  seq: number;
  ts: number; // epoch millis
  level: LogLevel;
  source: 'server' | 'client';
  message: string;
  meta?: unknown;
}

/**
 * Very small in-memory ring buffer for logs.
 *
 * Notes:
 * - This is best-effort and process-local. In serverless/edge it won't be reliable.
 * - For our docker-compose dev environment it's good enough.
 */
class LogBuffer {
  private readonly maxEntries: number;
  private entries: BufferedLogEntry[] = [];
  /**
   * Starts from the clock, so that numbers also grow across restarts. Otherwise a browser
   * that outlives a restart would skip new entries as already seen.
   */
  private lastSeq = Date.now() * 1000;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  add(entry: Omit<BufferedLogEntry, 'seq'>) {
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

function readMaxEntriesFromEnv(defaultValue: number): number {
  const raw = process.env.APP_LOGS_SERVER_MAX_ENTRIES;
  if (!raw) return defaultValue;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : defaultValue;
}

/** Reads the number of the last entry a client has, or undefined if it has none. */
export function readLastSeq(request: Request): number | undefined {
  const raw =
    request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('lastEventId');
  return raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export function getServerLogBuffer(opts?: { maxEntries?: number }) {
  if (!globalThis.__NEXTJS_DASH_LOG_BUFFER__) {
    const max = opts?.maxEntries ?? readMaxEntriesFromEnv(2000);
    globalThis.__NEXTJS_DASH_LOG_BUFFER__ = new LogBuffer(max);
  }
  return globalThis.__NEXTJS_DASH_LOG_BUFFER__;
}
