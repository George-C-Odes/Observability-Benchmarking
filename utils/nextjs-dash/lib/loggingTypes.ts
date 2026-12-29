export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** A log level setting. `silent` turns logging off. */
export type LogThreshold = LogLevel | 'silent';

type ServerLogOutput = 'plain' | 'json';

/** One line of the Logs page. */
export type LogEntry = {
  /** Identifies the entry within its source. Later entries have higher numbers. */
  seq: number;
  /** Epoch milliseconds. */
  ts: number;
  level: LogLevel;
  source: 'server' | 'client';
  message: string;
  meta?: unknown;
};

export type LoggingRuntimeConfig = {
  /** For `createClientLogger` in the browser. */
  clientLogLevel: LogThreshold;

  /** For the container output and the server log buffer. */
  serverLogLevel: LogThreshold;

  /**
   * Format of the container output.
   * - plain: console output that is easy to read
   * - json: one JSON line per entry, for log scrapers such as Grafana Alloy
   */
  serverLogOutput: ServerLogOutput;
};

export const DEFAULT_LOGGING_RUNTIME_CONFIG: LoggingRuntimeConfig = {
  clientLogLevel: 'info',
  serverLogLevel: 'info',
  serverLogOutput: 'plain',
};
