import type { LogLevel, LogThreshold } from './loggingTypes';

const LEVEL_ORDER: Record<LogThreshold, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 50,
};

export function isLogThreshold(value: string): value is LogThreshold {
  return Object.hasOwn(LEVEL_ORDER, value);
}

export function passesThreshold(level: LogLevel, threshold: LogThreshold): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[threshold];
}
