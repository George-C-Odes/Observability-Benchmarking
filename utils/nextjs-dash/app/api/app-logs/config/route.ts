import { okJson } from '@/lib/apiResponses';
import { withApiRoute } from '@/lib/routeWrapper';
import { envNumber } from '@/lib/env';
import { readServerLogsMaxEntries } from '@/lib/logBuffer';
import {
  DEFAULT_APP_LOGS_RUNTIME_CONFIG,
  type AppLogsRuntimeConfig,
} from '@/lib/runtimeConfigTypes';

export const GET = withApiRoute({ name: 'APP_LOGS_CONFIG_API', quiet: true }, function GET() {
  const payload: AppLogsRuntimeConfig = {
    clientMaxEntries: envNumber(
      'APP_LOGS_CLIENT_MAX_ENTRIES',
      DEFAULT_APP_LOGS_RUNTIME_CONFIG.clientMaxEntries,
    ),
    serverMaxEntries: readServerLogsMaxEntries(),
  };

  return okJson(payload, {
    headers: {
      'Cache-Control': 'no-store, max-age=0',
    },
  });
});
