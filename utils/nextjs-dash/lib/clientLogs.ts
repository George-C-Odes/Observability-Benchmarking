import type { LogEntry, LogLevel } from './loggingTypes';
import { DEFAULT_APP_LOGS_RUNTIME_CONFIG } from './runtimeConfigTypes';

type Subscriber = (entries: LogEntry[]) => void;

declare global {
  // Persist across HMR in dev
  var __NEXTJS_DASH_CLIENT_LOGS__:
    | {
        entries: LogEntry[];
        lastSeq: number;
        subscribers: Set<Subscriber>;
        installed: boolean;
        maxEntries: number;
      }
    | undefined;
}

function getState() {
  if (!globalThis.__NEXTJS_DASH_CLIENT_LOGS__) {
    globalThis.__NEXTJS_DASH_CLIENT_LOGS__ = {
      entries: [],
      lastSeq: 0,
      subscribers: new Set(),
      installed: false,
      maxEntries: DEFAULT_APP_LOGS_RUNTIME_CONFIG.clientMaxEntries,
    };
  }
  return globalThis.__NEXTJS_DASH_CLIENT_LOGS__;
}

function notify() {
  const s = getState();
  for (const sub of s.subscribers) {
    sub([...s.entries]);
  }
}

function append(level: LogLevel, args: unknown[]) {
  const s = getState();
  const message = args
    .map((a) => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return a.stack || a.message;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');

  s.lastSeq += 1;
  s.entries.push({ seq: s.lastSeq, ts: Date.now(), level, source: 'client', message });
  if (s.entries.length > s.maxEntries) {
    s.entries = s.entries.slice(s.entries.length - s.maxEntries);
  }
  notify();
}

export function installConsoleCapture() {
  const s = getState();
  if (s.installed) return;

  const levels = {
    log: 'info',
    info: 'info',
    warn: 'warn',
    error: 'error',
    debug: 'debug',
  } as const;
  for (const method of Object.keys(levels) as (keyof typeof levels)[]) {
    const original = console[method];
    console[method] = (...args: unknown[]) => {
      original(...args);
      append(levels[method], args);
    };
  }

  // The browser prints these to the console itself, without calling console.error.
  window.addEventListener('error', (event) => {
    append('error', ['Uncaught', event.error ?? event.message]);
  });
  window.addEventListener('unhandledrejection', (event) => {
    append('error', ['Uncaught (in promise)', event.reason]);
  });

  s.installed = true;
}

export function subscribeClientLogs(subscriber: Subscriber) {
  const s = getState();
  s.subscribers.add(subscriber);
  subscriber([...s.entries]);
  return () => {
    s.subscribers.delete(subscriber);
  };
}

export function clearClientLogs() {
  const s = getState();
  s.entries = [];
  notify();
}

export function setClientLogsMaxEntries(maxEntries: number) {
  const s = getState();
  if (!Number.isFinite(maxEntries) || maxEntries <= 0) return;
  s.maxEntries = maxEntries;
  if (s.entries.length > s.maxEntries) {
    s.entries = s.entries.slice(s.entries.length - s.maxEntries);
    notify();
  }
}
