import { envString } from './env';
import {
  DEFAULT_LOGGING_RUNTIME_CONFIG as DEFAULTS,
  type LoggingRuntimeConfig,
  type LogThreshold,
} from './loggingTypes';
import { isLogThreshold } from './logLevels';

function readThreshold(name: string, defaultValue: LogThreshold): LogThreshold {
  const value = envString(name, defaultValue).trim().toLowerCase();
  return isLogThreshold(value) ? value : defaultValue;
}

/** Reads the logging settings of the container. An invalid value counts as missing. */
export function readLoggingConfig(): LoggingRuntimeConfig {
  const output = envString('NEXTJS_DASH_SERVER_LOG_OUTPUT', DEFAULTS.serverLogOutput)
    .trim()
    .toLowerCase();
  return {
    clientLogLevel: readThreshold('NEXTJS_DASH_CLIENT_LOG_LEVEL', DEFAULTS.clientLogLevel),
    serverLogLevel: readThreshold('NEXTJS_DASH_SERVER_LOG_LEVEL', DEFAULTS.serverLogLevel),
    serverLogOutput: output === 'plain' || output === 'json' ? output : DEFAULTS.serverLogOutput,
  };
}
