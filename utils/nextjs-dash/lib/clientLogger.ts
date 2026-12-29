/**
 * Browser logger. It writes to the console, from where `clientLogs` copies the entries to the
 * Logs page.
 */

import { DEFAULT_LOGGING_RUNTIME_CONFIG, type LogLevel, type LogThreshold } from './loggingTypes';
import { passesThreshold } from './logLevels';

declare global {
  // Persist across HMR in dev.
  var __NEXTJS_DASH_CLIENT_LOG_LEVEL__: LogThreshold | undefined;
}

export function setClientLogLevel(level: LogThreshold) {
  globalThis.__NEXTJS_DASH_CLIENT_LOG_LEVEL__ = level;
}

function shouldLog(level: LogLevel): boolean {
  return passesThreshold(
    level,
    globalThis.__NEXTJS_DASH_CLIENT_LOG_LEVEL__ ?? DEFAULT_LOGGING_RUNTIME_CONFIG.clientLogLevel,
  );
}

function write(level: LogLevel, prefix: string, args: unknown[]) {
  if (!shouldLog(level)) return;
  const payload = [prefix, ...args] as const;
  switch (level) {
    case 'error':
      console.error(...payload);
      break;
    case 'warn':
      console.warn(...payload);
      break;
    case 'debug':
      console.debug(...payload);
      break;
    default:
      console.log(...payload);
  }
}

export function createClientLogger(scope: string) {
  const prefix = `[client][${scope}]`;
  return {
    debug: (...args: unknown[]) => write('debug', prefix, args),
    info: (...args: unknown[]) => write('info', prefix, args),
    warn: (...args: unknown[]) => write('warn', prefix, args),
    error: (...args: unknown[]) => write('error', prefix, args),
  };
}
