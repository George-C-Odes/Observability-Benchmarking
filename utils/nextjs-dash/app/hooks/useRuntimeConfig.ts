'use client';

import { useEffect, useState } from 'react';
import { createClientLogger } from '@/lib/clientLogger';
import { fetchJson } from '@/lib/fetchJson';
import { DEFAULT_LOGGING_RUNTIME_CONFIG } from '@/lib/loggingTypes';
import {
  DEFAULT_APP_LOGS_RUNTIME_CONFIG,
  DEFAULT_SCRIPT_RUNNER_RUNTIME_CONFIG,
  DEFAULT_SERVICE_ACTIONS_RUNTIME_CONFIG,
} from '@/lib/runtimeConfigTypes';

const clientLogger = createClientLogger('RuntimeConfig');

/**
 * Creates a hook that reads settings of the container once. Until they arrive, and if they can't
 * be read, it returns the defaults.
 */
function createRuntimeConfigHook<T extends object>(endpoint: string, defaults: T): () => T {
  return function useRuntimeConfig() {
    const [config, setConfig] = useState(defaults);

    useEffect(() => {
      const controller = new AbortController();
      fetchJson<Partial<T>>(endpoint, { cache: 'no-store', signal: controller.signal })
        .then((values) => setConfig({ ...defaults, ...values }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          clientLogger.error(`Failed to load ${endpoint}. Using the defaults.`, error);
        });
      return () => controller.abort();
    }, []);

    return config;
  };
}

export const useAppLogsConfig = createRuntimeConfigHook(
  '/api/app-logs/config',
  DEFAULT_APP_LOGS_RUNTIME_CONFIG,
);

export const useLoggingConfig = createRuntimeConfigHook(
  '/api/logging/config',
  DEFAULT_LOGGING_RUNTIME_CONFIG,
);

export const useScriptRunnerConfig = createRuntimeConfigHook(
  '/api/script-runner/config',
  DEFAULT_SCRIPT_RUNNER_RUNTIME_CONFIG,
);

export const useServiceActionsConfig = createRuntimeConfigHook(
  '/api/service-actions/config',
  DEFAULT_SERVICE_ACTIONS_RUNTIME_CONFIG,
);
