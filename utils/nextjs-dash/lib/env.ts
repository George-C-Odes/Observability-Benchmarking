/**
 * Small helpers for parsing environment variables. Server only; the browser gets its settings
 * from the runtime config endpoints.
 */

/** Accepts numbers from 1. Anything else counts as missing. */
export function envNumber(name: string, defaultValue: number): number {
  const n = Number(process.env[name] || defaultValue);
  return Number.isFinite(n) && n >= 1 ? n : defaultValue;
}

export function envString(name: string, defaultValue: string): string {
  return process.env[name] || defaultValue;
}
