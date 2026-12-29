import { getServerLogBuffer } from './logBuffer';
import { readLoggingConfig } from './loggingConfig';
import type { LogLevel } from './loggingTypes';
import { passesThreshold } from './logLevels';
import { getRequestId } from './requestContext';

function formatArgs(args: unknown[]): { message: string; meta?: unknown } {
  // Keep the message readable, but don't lose objects.
  const parts: string[] = [];
  const meta: unknown[] = [];

  for (const a of args) {
    if (typeof a === 'string') {
      parts.push(a);
    } else if (a instanceof Error) {
      parts.push(a.message);
      meta.push({ name: a.name, message: a.message, stack: a.stack });
    } else {
      try {
        parts.push(JSON.stringify(a));
      } catch {
        parts.push(String(a));
      }
      meta.push(a);
    }
  }

  const message = parts.join(' ');
  return meta.length ? { message, meta } : { message };
}

export function logServer(level: LogLevel, ...args: unknown[]) {
  const { serverLogLevel, serverLogOutput } = readLoggingConfig();
  if (!passesThreshold(level, serverLogLevel)) return;
  const { message, meta } = formatArgs(args);
  const requestId = getRequestId();

  getServerLogBuffer().add({
    ts: Date.now(),
    level,
    source: 'server',
    message,
    meta: requestId ? { requestId, meta } : meta,
  });

  if (serverLogOutput === 'plain') {
    // The request ID may come from the client's x-request-id
    // header, so keep it out of the format-string position: a literal '%s' prints it verbatim.
    const prefix = requestId ? `[rid:${requestId}]` : '';
    switch (level) {
      case 'error':
        console.error('%s', prefix, ...args);
        break;
      case 'warn':
        console.warn('%s', prefix, ...args);
        break;
      case 'debug':
        console.debug('%s', prefix, ...args);
        break;
      default:
        console.log('%s', prefix, ...args);
    }
    return;
  }

  // One JSON line per entry, from which Grafana Alloy can set detected_level.
  const payload = {
    ts: new Date().toISOString(),
    level,
    source: 'nextjs-dash',
    requestId: requestId ?? undefined,
    message,
    meta: meta ?? undefined,
  };

  const line = JSON.stringify(payload);

  switch (level) {
    case 'error':
      console.error(line);
      break;
    case 'warn':
      console.warn(line);
      break;
    case 'debug':
      console.debug(line);
      break;
    default:
      console.log(line);
  }
}

export const serverLogger = {
  debug: (...args: unknown[]) => logServer('debug', ...args),
  info: (...args: unknown[]) => logServer('info', ...args),
  warn: (...args: unknown[]) => logServer('warn', ...args),
  error: (...args: unknown[]) => logServer('error', ...args),
} as const;
