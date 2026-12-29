'use client';

import { useEffect } from 'react';
import { createClientLogger, setClientLogLevel } from '@/lib/clientLogger';
import { useLoggingConfig } from '@/app/hooks/useRuntimeConfig';
import { collectClientSystemInfo } from '@/lib/systemInfo';
import { getRuntimeConfig } from '@/lib/runtimeConfig';

export function BootLogger() {
  const { clientLogLevel } = useLoggingConfig();

  useEffect(() => {
    setClientLogLevel(clientLogLevel);
  }, [clientLogLevel]);

  useEffect(() => {
    const clientLogger = createClientLogger('Boot');

    // Defer logging slightly to avoid competing with hydration/layout.
    const id = window.setTimeout(() => {
      const { systemInfo } = getRuntimeConfig();
      const clientInfo = collectClientSystemInfo();

      // Log in the same order as the SystemInfo page:
      // 1) server info
      // 2) client info
      if (systemInfo) {
        clientLogger.info('System info (server)', systemInfo);
      } else {
        clientLogger.warn('System info (server) not available');
      }
      clientLogger.info('System info (client)', clientInfo);
    }, 0);

    return () => window.clearTimeout(id);
  }, []);

  return null;
}
